import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { randomBytes } from "node:crypto"
import { SignJWT } from "jose"
import { appClient, ensureVerified, ownerClient } from "./env"
import { SEED_ORG_ID, USERS, seedBusinessData, type Seed } from "./seed"

const BD_TABLES = [
  "bd_companies",
  "bd_company_history",
  "bd_service_types",
  "bd_lead_sources",
  "bd_enquiries",
  "bd_enquiry_history",
  "bd_follow_ups",
  "bd_followup_tasks",
  "bd_quotations",
  "bd_quotation_items",
  "bd_quotation_history",
  "bd_work_orders",
  "bd_work_history",
  "bd_invoices",
  "bd_payments",
  "bd_payment_allocations",
]
const RECRUITMENT_TABLES = [
  "settings",
  "stage_definitions",
  "stage_aliases",
  "lead_sources",
  "source_aliases",
  "lookup_values",
  "exchange_rates",
  "import_mappings",
  "import_batches",
  "import_rows",
  "import_row_issues",
  "leads",
  "hr_service_leads",
  "lead_snapshots",
  "lead_stage_events",
  "income_entries",
  "income_payments",
  "targets",
  "consultant_budgets",
]
const DENIED = { code: "42501" } // insufficient_privilege / row-level security violation

export function rlsSuite() {
  describe("Row-Level Security under the restricted runtime role (real PostgreSQL)", () => {
    const owner = ownerClient(2)
    const app = appClient(5)
    let d: Seed
    let recruitmentLeadId: string
    let recruitmentStageId: number
    type Tx = Parameters<Parameters<typeof app.begin>[1]>[0]
    const testKey = randomBytes(32)
    const tokenFor = (sub: string, claims: { aud?: string; exp?: number; kid?: string } = {}) => {
      const now = Math.floor(Date.now() / 1000)
      return new SignJWT({ org_id: "00000000-0000-4000-8000-000000000001" })
        .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: claims.kid ?? "pg-test" })
        .setIssuer("meptor-mis")
        .setAudience(claims.aud ?? "meptor-mis-db")
        .setSubject(sub)
        .setIssuedAt(now)
        .setExpirationTime(claims.exp ?? now + 120)
        .sign(testKey)
    }
    const asToken = <T>(token: string | null, fn: (tx: Tx) => Promise<T>) =>
      app.begin(async (tx) => {
        if (token !== null) await tx`select set_config('app.identity_token', ${token}, true)`
        return fn(tx)
      }) as Promise<T>
    /** Same transaction-local token context as the application. */
    const as = <T>(userId: string | null, fn: (tx: Tx) => Promise<T>) =>
      app.begin(async (tx) => {
        if (userId !== null) await tx`select set_config('app.identity_token', ${await tokenFor(userId)}, true)`
        return fn(tx)
      }) as Promise<T>
    const ids = (rows: readonly Record<string, unknown>[]) => rows.map((r) => String(r.id)).sort()

    beforeAll(async () => {
      await ensureVerified()
      process.env.DATABASE_IDENTITY_HMAC_KEY = testKey.toString("hex")
      process.env.DATABASE_IDENTITY_KEY_ID = "pg-test"
      await owner`insert into identity_verification_keys (key_id, secret) values ('pg-test', ${testKey})`
      d = await seedBusinessData(owner)
      await owner`insert into settings (organisation_id, key, value) values ('00000000-0000-4000-8000-000000000001', 'pg-employee-readable', 'true'::jsonb)`
      const [stage] =
        await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category) values ('00000000-0000-4000-8000-000000000001', 'candidate','pg_identity_test','PG identity test',1,'open') returning id`
      recruitmentStageId = Number(stage.id)
      await owner`insert into lead_sources (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', 'PG identity test')`
      const [lead] =
        await owner`insert into leads (organisation_id, lead_type, name, enquiry_date, stage_id, assigned_to) values ('00000000-0000-4000-8000-000000000001', 'candidate','Legacy assigned name','2026-01-01',${recruitmentStageId},'Employee One') returning id`
      recruitmentLeadId = String(lead.id)
    })
    afterAll(async () => {
      await Promise.allSettled([owner.end(), app.end()])
    })

    describe("role design", () => {
      it("runtime role is not a superuser, has no BYPASSRLS, owns nothing and cannot create objects", async () => {
        const [r] = await app`select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user`
        expect(r).toMatchObject({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false })
        const owned =
          await app`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and pg_get_userbyid(c.relowner) = current_user`
        expect(owned).toHaveLength(0)
        await expect(app.unsafe("create table rogue (id int)")).rejects.toMatchObject(DENIED)
      })

      it("all 16 bd_* tables are owned by the migration role, have RLS enabled and policies", async () => {
        const rows = await owner`select c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) as owner_role
          from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname like 'bd\\_%' and c.relkind = 'r'`
        expect(rows.map((r) => r.relname).sort()).toEqual([...BD_TABLES].sort())
        const [me] = await owner`select current_user as u`
        for (const r of rows) {
          expect(r.relrowsecurity, r.relname).toBe(true)
          expect(r.owner_role, r.relname).toBe(me.u)
        }
        const withPolicy = await owner`select distinct tablename from pg_policies where schemaname = 'public' and tablename like 'bd\\_%'`
        expect(withPolicy.map((r) => r.tablename).sort()).toEqual([...BD_TABLES].sort())
      })

      it("the runtime role cannot alter policies, disable RLS, truncate, delete history or become the owner", async () => {
        await expect(app.unsafe(`alter table bd_payments disable row level security`)).rejects.toMatchObject(DENIED)
        await expect(app.unsafe(`drop policy "bd_payments_select" on bd_payments`)).rejects.toMatchObject(DENIED)
        await expect(app.unsafe(`create policy rogue on bd_payments using (true)`)).rejects.toMatchObject(DENIED)
        await expect(app.unsafe(`truncate bd_payments`)).rejects.toMatchObject(DENIED)
        await expect(as(USERS.admin.id, (tx) => tx`delete from bd_payments`)).rejects.toMatchObject(DENIED)
        await expect(app.unsafe(`set role meptor_migrator`)).rejects.toMatchObject(DENIED)
      })

      it("every recruitment table has RLS and policy coverage", async () => {
        const rows =
          await owner`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname = any(${RECRUITMENT_TABLES}) and c.relkind='r'`
        expect(rows.map((r) => r.relname).sort()).toEqual([...RECRUITMENT_TABLES].sort())
        expect(rows.every((r) => r.relrowsecurity)).toBe(true)
        const policyRows =
          await owner`select distinct tablename from pg_policies where schemaname='public' and tablename = any(${RECRUITMENT_TABLES})`
        expect(policyRows.map((r) => r.tablename).sort()).toEqual([...RECRUITMENT_TABLES].sort())
      })

      it("consultant_budgets (0016): staff write, viewers read only, employees and banned users see nothing, the grant is limited to data access", async () => {
        const row = { c: USERS.e1.id }
        await owner`insert into consultant_budgets (organisation_id, consultant_id, period_start, currency, budget_amount, feedback) values ('00000000-0000-4000-8000-000000000001', ${row.c}, '2026-01-01', 'INR', 1000, 'seed')`
        const count = (who: string) => as(who, async (tx) => Number((await tx`select count(*)::int as n from consultant_budgets`)[0].n))
        expect(await count(USERS.admin.id)).toBeGreaterThan(0)
        expect(await count(USERS.manager.id)).toBeGreaterThan(0)
        expect(await count(USERS.viewer.id)).toBeGreaterThan(0)
        expect(await count(USERS.e1.id)).toBe(0)
        expect(await count(USERS.banned.id)).toBe(0)
        await expect(
          as(
            USERS.viewer.id,
            (tx) => tx`insert into consultant_budgets (consultant_id, period_start, currency) values (${row.c}, '2026-02-01', 'INR')`,
          ),
        ).rejects.toMatchObject(DENIED)
        await expect(
          as(
            USERS.e1.id,
            (tx) => tx`insert into consultant_budgets (consultant_id, period_start, currency) values (${row.c}, '2026-02-01', 'INR')`,
          ),
        ).rejects.toMatchObject(DENIED)
        await as(USERS.manager.id, async (tx) => {
          await tx`insert into consultant_budgets (organisation_id, consultant_id, period_start, currency, budget_amount) values ('00000000-0000-4000-8000-000000000001', ${row.c}, '2026-03-01', 'INR', 500)`
          const upd = await tx`update consultant_budgets set feedback = 'ok' where period_start = '2026-03-01' returning id`
          expect(upd).toHaveLength(1)
        })
        // a viewer's update/delete silently affects no rows
        expect(await as(USERS.viewer.id, (tx) => tx`update consultant_budgets set feedback = 'x' returning id`)).toHaveLength(0)
        expect(await as(USERS.viewer.id, (tx) => tx`delete from consultant_budgets returning id`)).toHaveLength(0)
        await expect(
          as(
            USERS.manager.id,
            (tx) =>
              tx`insert into consultant_budgets (consultant_id, period_start, currency, budget_amount) values (${row.c}, '2026-04-01', 'INR', -1)`,
          ),
        ).rejects.toBeTruthy()
        await as(USERS.manager.id, (tx) => tx`delete from consultant_budgets where period_start = '2026-03-01'`)
        await expect(app`truncate consultant_budgets`).rejects.toBeTruthy()
        await owner`delete from consultant_budgets where consultant_id = ${row.c}`
      })

      it("attempts to bypass RLS fail: row_security=off, forged role settings, forged context after the fact", async () => {
        // row_security = off raises an error for a role that would be filtered, instead of disabling RLS.
        await expect(
          as(USERS.e1.id, async (tx) => {
            await tx.unsafe("set local row_security = off")
            return tx`select id from bd_enquiries`
          }),
        ).rejects.toBeTruthy()
        // An application-supplied "role" setting changes nothing: roles come from the user table, not from settings.
        const forged = await as(USERS.e1.id, async (tx) => {
          await tx`select set_config('app.user_role', 'admin', true)`
          return tx`select id from bd_enquiries`
        })
        expect(ids(forged)).toEqual([d.en1])
        // A function cannot be made to report a different role than the user table says.
        const [{ role }] = await as(USERS.e1.id, (tx) => tx`select app_user_role() as role`)
        expect(role).toBe("employee")
      })
    })

    describe("default deny", () => {
      it("no user context: every bd_* table returns zero rows and writes are refused", async () => {
        for (const t of BD_TABLES) {
          const rows = await as(null, (tx) => tx.unsafe(`select 1 from ${t}`))
          expect(rows, t).toHaveLength(0)
        }
        await expect(as(null, (tx) => tx`insert into bd_companies (name) values ('x')`)).rejects.toMatchObject(DENIED)
      })

      it("invalid context (empty, unknown, banned user): zero rows", async () => {
        for (const id of ["", "no-such-user", USERS.banned.id]) {
          expect(await as(id, (tx) => tx`select id from bd_enquiries`), `id="${id}"`).toHaveLength(0)
          await expect(as(id, (tx) => tx`insert into bd_companies (name) values ('x')`)).rejects.toMatchObject(DENIED)
        }
      })

      it("rejects forged, modified, expired and wrong-audience identity tokens", async () => {
        const validEmployee = await tokenFor(USERS.e1.id)
        const [header, payload, signature] = validEmployee.split(".")
        const modified = `${header}.${payload.slice(0, -1)}${payload.endsWith("A") ? "B" : "A"}.${signature}`
        const fake = `${header}.${payload}.${Buffer.from(randomBytes(32)).toString("base64url")}`
        const invalid = [
          fake,
          modified,
          await tokenFor(USERS.admin.id, { exp: Math.floor(Date.now() / 1000) - 60 }),
          await tokenFor(USERS.admin.id, { aud: "another-service" }),
        ]
        for (const token of invalid) {
          expect(await asToken(token, (tx) => tx`select app_verified_claims() as claims`)).toMatchObject([{ claims: null }])
          expect(await asToken(token, (tx) => tx`select id from bd_enquiries`)).toHaveLength(0)
          expect(await asToken(token, (tx) => tx`select id from leads`)).toHaveLength(0)
        }
        await expect(app`select secret from identity_verification_keys`).rejects.toMatchObject(DENIED)
        const forgedSetting = await asToken(validEmployee, async (tx) => {
          await tx`select set_config('app.user_id', ${USERS.admin.id}, true)`
          return tx`select app_user_id() as id, app_user_role() as role`
        })
        expect(forgedSetting).toEqual([{ id: USERS.e1.id, role: "employee" }])
      })
    })

    describe("Admin", () => {
      it("reads everything and writes pipeline, finance and settings", async () => {
        expect(ids(await as(USERS.admin.id, (tx) => tx`select id from bd_enquiries`))).toEqual([d.en1, d.en2].sort())
        expect(await as(USERS.admin.id, (tx) => tx`select id from bd_payments`)).toHaveLength(3)
        await as(
          USERS.admin.id,
          (tx) =>
            tx`insert into bd_service_types (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', 'PG Admin Service')`,
        )
        await as(
          USERS.admin.id,
          (tx) => tx`insert into bd_companies (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', 'Admin Co')`,
        )
      })
      it("can read and modify recruitment records", async () => {
        expect(await as(USERS.admin.id, (tx) => tx`select id from leads where id=${recruitmentLeadId}`)).toHaveLength(1)
        await as(USERS.admin.id, (tx) => tx`update leads set notes='admin edit' where id=${recruitmentLeadId}`)
      })
    })

    describe("Manager", () => {
      it("reads all, writes pipeline and finance, but cannot change settings lists", async () => {
        expect(ids(await as(USERS.manager.id, (tx) => tx`select id from bd_enquiries`))).toEqual([d.en1, d.en2].sort())
        await as(
          USERS.manager.id,
          (tx) => tx`insert into bd_companies (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', 'Manager Co')`,
        )
        const upd = await as(USERS.manager.id, (tx) => tx`update bd_enquiries set priority = 'high' where id = ${d.en2} returning id`)
        expect(upd).toHaveLength(1)
        await expect(as(USERS.manager.id, (tx) => tx`insert into bd_lead_sources (name) values ('Mgr Source')`)).rejects.toMatchObject(
          DENIED,
        )
        expect(await as(USERS.manager.id, (tx) => tx`update bd_service_types set active = false returning id`)).toHaveLength(0)
      })
      it("can read and manage recruitment records", async () => {
        expect(await as(USERS.manager.id, (tx) => tx`select id from leads where id=${recruitmentLeadId}`)).toHaveLength(1)
        await as(USERS.manager.id, (tx) => tx`update leads set notes='manager edit' where id=${recruitmentLeadId}`)
      })
      it("can read shared settings but cannot change Admin-only settings", async () => {
        expect(await as(USERS.manager.id, (tx) => tx`select key from settings where key='pg-employee-readable'`)).toHaveLength(1)
        await expect(
          as(
            USERS.manager.id,
            (tx) =>
              tx`insert into settings (organisation_id,key,value) values ('00000000-0000-4000-8000-000000000001','pg-manager-setting','true'::jsonb)`,
          ),
        ).rejects.toMatchObject(DENIED)
      })
    })

    describe("Employee", () => {
      it("can read shared settings needed by Business Development, but cannot change them", async () => {
        expect(await as(USERS.e1.id, (tx) => tx`select key from settings where key='pg-employee-readable'`)).toHaveLength(1)
        await expect(
          as(
            USERS.e1.id,
            (tx) =>
              tx`insert into settings (organisation_id,key,value) values ('00000000-0000-4000-8000-000000000001','pg-employee-setting','true'::jsonb)`,
          ),
        ).rejects.toMatchObject(DENIED)
      })
      it("cannot access recruitment data, including a legacy free-text assigned_to value", async () => {
        expect(await as(USERS.e1.id, (tx) => tx`select id from leads where id=${recruitmentLeadId}`)).toHaveLength(0)
        expect(await as(USERS.e1.id, (tx) => tx`select id from leads`)).toHaveLength(0)
        await expect(
          as(
            USERS.e1.id,
            (tx) =>
              tx`insert into leads (lead_type,name,enquiry_date,stage_id) values ('candidate','blocked','2026-01-01',${recruitmentStageId})`,
          ),
        ).rejects.toMatchObject(DENIED)
      })
      it("sees only records assigned to them, through every related table", async () => {
        const e1 = USERS.e1.id
        expect(ids(await as(e1, (tx) => tx`select id from bd_enquiries`))).toEqual([d.en1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_companies`))).toEqual([d.c1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_follow_ups`))).toEqual([d.fu1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_followup_tasks`))).toEqual([d.t1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_quotations`))).toEqual([d.q1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_quotation_history`))).toEqual([d.qh1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_work_orders`))).toEqual([d.w1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_work_history`))).toEqual([d.wh1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_invoices`))).toEqual([d.i1])
        expect(ids(await as(e1, (tx) => tx`select id from bd_payments`))).toEqual([d.p1]) // p3 is unallocated: hidden
        expect(ids(await as(e1, (tx) => tx`select id from bd_payment_allocations`))).toEqual([d.al1])
        expect(await as(e1, (tx) => tx`select id from bd_service_types`)).not.toHaveLength(0) // shared lookup lists
        // Joins through related rows cannot leak the other employee's data either.
        const joined = await as(
          e1,
          (tx) =>
            tx`select a.id from bd_payment_allocations a join bd_invoices i on i.id = a.invoice_id join bd_work_orders w on w.id = i.work_order_id`,
        )
        expect(ids(joined)).toEqual([d.al1])
      })

      it("employee 2 sees only employee 2's records", async () => {
        expect(ids(await as(USERS.e2.id, (tx) => tx`select id from bd_enquiries`))).toEqual([d.en2])
        expect(ids(await as(USERS.e2.id, (tx) => tx`select id from bd_invoices`))).toEqual([d.i2])
      })

      it("the list of own rows (reading) and the check of one row (writing) agree for everybody, on every table", async () => {
        const ONE_ROW = {
          bd_companies: "app_assigned_company(id)",
          bd_company_history: "app_assigned_company(company_id)",
          bd_enquiry_history: "app_assigned_enquiry(enquiry_id)",
          bd_follow_ups: "app_assigned_enquiry(enquiry_id)",
          bd_followup_tasks: "app_assigned_enquiry(enquiry_id)",
          bd_quotations: "app_assigned_quote(id)",
          bd_quotation_items: "app_assigned_quote(quotation_id)",
          bd_quotation_history: "app_assigned_quote(quotation_id)",
          bd_work_history: "app_assigned_work(work_order_id)",
          bd_invoices: "app_assigned_work(work_order_id)",
          bd_payment_allocations: "app_assigned_invoice(invoice_id)",
          bd_payments: "app_assigned_payment(id)",
        }
        // The seed leaves three tables empty; give each employee a row there too.
        for (const [company, enquiry, quote] of [
          [d.c1, d.en1, d.q1],
          [d.c2, d.en2, d.q2],
        ]) {
          await owner`insert into bd_company_history (organisation_id, company_id, changes) values (${SEED_ORG_ID}, ${company}, '{}')`
          await owner`insert into bd_enquiry_history (organisation_id, enquiry_id, changes) values (${SEED_ORG_ID}, ${enquiry}, '{}')`
          await owner`insert into bd_quotation_items (organisation_id, quotation_id, line_no, description, quantity_milli, unit_price_minor, gross_minor, tax_minor, total_minor)
            values (${SEED_ORG_ID}, ${quote}, 1, 'Seed', 1000, 100000, 100000, 0, 100000)`
        }
        for (const [table, check] of Object.entries(ONE_ROW))
          for (const u of Object.values(USERS)) {
            const seen = ids(await as(u.id, (tx) => tx.unsafe(`select id from ${table}`)))
            // The owner role is not limited by the rules, so this asks the one-row check about every row of the organisation.
            const allowed = await owner.begin(async (tx) => {
              await tx`select set_config('app.identity_token', ${await tokenFor(u.id)}, true)`
              return tx.unsafe(
                `select id from ${table} where organisation_id = app_current_org_id() and (app_reads_all() or (app_is_employee() and ${check}))`,
              )
            })
            expect(seen, `${table} for ${u.id}`).toEqual(ids(allowed))
            if (u === USERS.e1 || u === USERS.e2) expect(seen, `${table} for ${u.id}`).not.toHaveLength(0)
          }
        for (const table of ["bd_company_history", "bd_enquiry_history", "bd_quotation_items"]) await owner.unsafe(`delete from ${table}`)
      })

      it("only the application role may ask for the lists of own rows", async () => {
        const rows = await owner`select p.proname as name, p.prosecdef as definer, p.proconfig::text as path,
            array(select distinct coalesce(r.rolname, 'PUBLIC') from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  left join pg_roles r on r.oid = a.grantee where a.grantee <> p.proowner)::text as may_call
          from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'app\\_my\\_%'`
        expect(rows).toHaveLength(6)
        for (const r of rows)
          expect(r, r.name).toMatchObject({ definer: true, may_call: "{meptor_app}", path: expect.stringContaining("pg_catalog, public") })
      })

      it("cannot read another employee's record by id (direct lookups return nothing)", async () => {
        expect(await as(USERS.e1.id, (tx) => tx`select id from bd_enquiries where id = ${d.en2}`)).toHaveLength(0)
        expect(await as(USERS.e1.id, (tx) => tx`select id from bd_payment_allocations where id = ${d.al2}`)).toHaveLength(0)
        expect(await as(USERS.e1.id, (tx) => tx`select id from bd_quotation_history where id = ${d.qh2}`)).toHaveLength(0)
      })

      it("cannot modify another employee's records (0 rows affected) but can update their own", async () => {
        expect(
          await as(USERS.e1.id, (tx) => tx`update bd_enquiries set status = 'Interested' where id = ${d.en2} returning id`),
        ).toHaveLength(0)
        expect(
          await as(USERS.e1.id, (tx) => tx`update bd_work_orders set status = 'On Hold' where id = ${d.w2} returning id`),
        ).toHaveLength(0)
        expect(
          await as(USERS.e1.id, (tx) => tx`update bd_followup_tasks set status = 'Done' where id = ${d.t2} returning id`),
        ).toHaveLength(0)
        expect(
          await as(USERS.e1.id, (tx) => tx`update bd_enquiries set status = 'Interested' where id = ${d.en1} returning id`),
        ).toHaveLength(1)
        expect(
          await as(USERS.e1.id, (tx) => tx`update bd_work_orders set status = 'On Hold' where id = ${d.w1} returning id`),
        ).toHaveLength(1)
        const [{ status }] = await owner`select status from bd_enquiries where id = ${d.en2}`
        expect(status).toBe("New")
      })

      it("cannot reassign their enquiry to someone else or hand it to themselves from another employee", async () => {
        await expect(
          as(USERS.e1.id, (tx) => tx`update bd_enquiries set assignee_id = ${USERS.e2.id} where id = ${d.en1}`),
        ).rejects.toMatchObject(DENIED)
        expect(
          await as(USERS.e1.id, (tx) => tx`update bd_enquiries set assignee_id = ${USERS.e1.id} where id = ${d.en2} returning id`),
        ).toHaveLength(0)
      })

      it("can add follow-ups and work history only for assigned records, attributed to themselves", async () => {
        await as(
          USERS.e1.id,
          (tx) =>
            tx`insert into bd_follow_ups (organisation_id, enquiry_id, attempt_number, actual_date, outcome, performed_by) values ('00000000-0000-4000-8000-000000000001', ${d.en1}, 2, '2026-01-08', 'Connected', ${USERS.e1.id})`,
        )
        await expect(
          as(
            USERS.e1.id,
            (tx) =>
              tx`insert into bd_follow_ups (enquiry_id, attempt_number, actual_date, outcome, performed_by) values (${d.en2}, 2, '2026-01-08', 'Connected', ${USERS.e1.id})`,
          ),
        ).rejects.toMatchObject(DENIED)
        await expect(
          as(
            USERS.e1.id,
            (tx) =>
              tx`insert into bd_follow_ups (enquiry_id, attempt_number, actual_date, outcome, performed_by) values (${d.en1}, 3, '2026-01-08', 'Connected', ${USERS.e2.id})`,
          ),
        ).rejects.toMatchObject(DENIED)
        await as(
          USERS.e1.id,
          (tx) =>
            tx`insert into bd_work_history (organisation_id, work_order_id, to_status, actor_id) values ('00000000-0000-4000-8000-000000000001', ${d.w1}, 'On Hold', ${USERS.e1.id})`,
        )
        await expect(
          as(
            USERS.e1.id,
            (tx) => tx`insert into bd_work_history (work_order_id, to_status, actor_id) values (${d.w2}, 'On Hold', ${USERS.e1.id})`,
          ),
        ).rejects.toMatchObject(DENIED)
      })

      it("cannot create companies, enquiries, quotations, invoices, payments or allocations", async () => {
        const e1 = USERS.e1.id
        await expect(as(e1, (tx) => tx`insert into bd_companies (name) values ('Nope')`)).rejects.toMatchObject(DENIED)
        await expect(
          as(e1, (tx) => tx`insert into bd_enquiries (company_id, enquiry_date, assignee_id) values (${d.c1}, '2026-01-01', ${e1})`),
        ).rejects.toMatchObject(DENIED)
        await expect(
          as(
            e1,
            (tx) =>
              tx`insert into bd_invoices (invoice_number, company_id, work_order_id, invoice_date, amount_minor, currency) values ('NOPE', ${d.c1}, ${d.w1}, '2026-01-01', 1, 'INR')`,
          ),
        ).rejects.toMatchObject(DENIED)
        await expect(
          as(
            e1,
            (tx) =>
              tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key) values (${d.c1}, '2026-01-01', 1, 'INR', 'nope')`,
          ),
        ).rejects.toMatchObject(DENIED)
        await expect(
          as(e1, (tx) => tx`insert into bd_payment_allocations (payment_id, invoice_id, amount_minor) values (${d.p3}, ${d.i1}, 1)`),
        ).rejects.toMatchObject(DENIED)
        await expect(as(e1, (tx) => tx`insert into bd_service_types (name) values ('nope')`)).rejects.toMatchObject(DENIED)
      })
    })

    describe("Viewer (read-only)", () => {
      it("can read recruitment but cannot modify it", async () => {
        expect(await as(USERS.viewer.id, (tx) => tx`select id from leads where id=${recruitmentLeadId}`)).toHaveLength(1)
        expect(
          await as(USERS.viewer.id, (tx) => tx`update leads set notes='viewer edit' where id=${recruitmentLeadId} returning id`),
        ).toHaveLength(0)
        await expect(
          as(
            USERS.viewer.id,
            (tx) =>
              tx`insert into leads (lead_type,name,enquiry_date,stage_id) values ('candidate','blocked','2026-01-01',${recruitmentStageId})`,
          ),
        ).rejects.toMatchObject(DENIED)
      })
      it("reads all Business Development data", async () => {
        expect(ids(await as(USERS.viewer.id, (tx) => tx`select id from bd_enquiries`))).toEqual([d.en1, d.en2].sort())
        expect(await as(USERS.viewer.id, (tx) => tx`select id from bd_payment_allocations`)).toHaveLength(2)
      })
      it("cannot insert, update or delete anything", async () => {
        const v = USERS.viewer.id
        await expect(as(v, (tx) => tx`insert into bd_companies (name) values ('Nope')`)).rejects.toMatchObject(DENIED)
        await expect(
          as(
            v,
            (tx) =>
              tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key) values (${d.c1}, '2026-01-01', 1, 'INR', 'v-nope')`,
          ),
        ).rejects.toMatchObject(DENIED)
        expect(await as(v, (tx) => tx`update bd_enquiries set status = 'Interested' returning id`)).toHaveLength(0)
        expect(await as(v, (tx) => tx`update bd_work_orders set status = 'Completed' returning id`)).toHaveLength(0)
        // 0057: DELETE policy is admin-only, so a viewer delete matches nothing (and the archived-only guard stops admins too).
        expect(await as(v, (tx) => tx`delete from bd_enquiries returning id`)).toHaveLength(0)
      })
    })

    describe("Finance restrictions", () => {
      it("only Admin and Manager can write invoices, payments and allocations", async () => {
        const row = (key: string) => (tx: Tx) =>
          tx`insert into bd_payments (organisation_id, company_id, payment_date, amount_minor, currency, idempotency_key) values ('00000000-0000-4000-8000-000000000001', ${d.c1}, '2026-01-01', 1, 'INR', ${key}) returning id`
        expect(await as(USERS.manager.id, row("fin-mgr"))).toHaveLength(1)
        expect(await as(USERS.admin.id, row("fin-adm"))).toHaveLength(1)
        await expect(as(USERS.viewer.id, row("fin-v"))).rejects.toMatchObject(DENIED)
        await expect(as(USERS.e1.id, row("fin-e"))).rejects.toMatchObject(DENIED)
      })
      it("payments and allocations cannot be updated by anyone (append-only; DELETE is admin+archived only, 0057)", async () => {
        await expect(as(USERS.admin.id, (tx) => tx`update bd_payments set amount_minor = 1 where id = ${d.p1}`)).rejects.toMatchObject(
          DENIED,
        )
        await expect(
          as(USERS.admin.id, (tx) => tx`update bd_payment_allocations set amount_minor = 1 where id = ${d.al1}`),
        ).rejects.toMatchObject(DENIED)
      })
      it("an invoice with an allocated payment can never be changed (0015)", async () => {
        await expect(as(USERS.admin.id, (tx) => tx`update bd_invoices set amount_minor = 1 where id = ${d.i1}`)).rejects.toMatchObject(
          DENIED,
        )
        await expect(
          as(USERS.manager.id, (tx) => tx`update bd_invoices set invoice_number = 'X' where id = ${d.i2}`),
        ).rejects.toMatchObject(DENIED)
      })
      it("staff may correct an unpaid invoice's number, dates and amount only (0015)", async () => {
        const [{ id }] =
          await owner`insert into bd_invoices (organisation_id, invoice_number, company_id, work_order_id, invoice_date, amount_minor, currency) values ('00000000-0000-4000-8000-000000000001', 'PGI-EDIT', ${d.c1}, ${d.w1}, '2026-01-10', 30000, 'INR') returning id`
        const fix = (userId: string) =>
          as(
            userId,
            (tx) =>
              tx`update bd_invoices set amount_minor = 25000, invoice_number = 'PGI-EDIT-2', due_date = '2026-02-01' where id = ${id} returning id`,
          )
        expect(await fix(USERS.manager.id)).toHaveLength(1)
        expect(await fix(USERS.admin.id)).toHaveLength(1)
        // Non-staff do not even see the row as updatable.
        expect(await fix(USERS.viewer.id)).toHaveLength(0)
        expect(await fix(USERS.e1.id)).toHaveLength(0)
        // Identity, ownership and currency never change.
        await expect(as(USERS.admin.id, (tx) => tx`update bd_invoices set company_id = ${d.c2} where id = ${id}`)).rejects.toMatchObject(
          DENIED,
        )
        await expect(as(USERS.admin.id, (tx) => tx`update bd_invoices set currency = 'USD' where id = ${id}`)).rejects.toMatchObject(DENIED)
        // Once a payment is allocated the invoice is final again.
        await owner`insert into bd_payment_allocations (organisation_id, payment_id, invoice_id, amount_minor) values ('00000000-0000-4000-8000-000000000001', ${d.p3}, ${id}, 100)`
        await expect(fix(USERS.admin.id)).rejects.toMatchObject(DENIED)
        const [row] = await owner`select amount_minor, invoice_number from bd_invoices where id = ${id}`
        expect(row).toMatchObject({ amount_minor: "25000", invoice_number: "PGI-EDIT-2" })
      })
    })

    describe("transactions, rollback and connection-pool isolation", () => {
      it("the user id disappears at COMMIT and at ROLLBACK, so a reused connection has no identity", async () => {
        const single = appClient(1) // exactly one physical connection: guaranteed reuse
        try {
          await single.begin(async (tx) => {
            await tx`select set_config('app.identity_token', ${await tokenFor(USERS.admin.id)}, true)`
            expect((await tx`select id from bd_enquiries`).length).toBe(2)
          })
          expect(await single`select id from bd_enquiries`).toHaveLength(0)
          expect((await single`select current_setting('app.identity_token', true) as v`)[0].v ?? "").toBe("")
          await single
            .begin(async (tx) => {
              await tx`select set_config('app.identity_token', ${await tokenFor(USERS.admin.id)}, true)`
              await tx`insert into bd_companies (name) values ('Rolled back by RLS test')`
              throw new Error("abort")
            })
            .catch(() => {})
          expect((await single`select current_setting('app.identity_token', true) as v`)[0].v ?? "").toBe("")
          expect(await single`select id from bd_enquiries`).toHaveLength(0)
          const [{ n }] = await owner`select count(*)::int as n from bd_companies where name = 'Rolled back by RLS test'`
          expect(n).toBe(0)
        } finally {
          await single.end()
        }
      })

      it("60 interleaved transactions from different users on a 3-connection pool never see each other's data", async () => {
        const pool = appClient(3)
        try {
          const plan = [USERS.e1, USERS.e2, USERS.admin, USERS.viewer, USERS.banned]
          const expected: Record<string, string[]> = {
            [USERS.e1.id]: [d.en1],
            [USERS.e2.id]: [d.en2],
            [USERS.admin.id]: [d.en1, d.en2].sort(),
            [USERS.viewer.id]: [d.en1, d.en2].sort(),
            [USERS.banned.id]: [],
          }
          const results = await Promise.all(
            Array.from({ length: 60 }, (_, i) => {
              const u = plan[i % plan.length]
              return pool.begin(async (tx) => {
                await tx`select set_config('app.identity_token', ${await tokenFor(u.id)}, true)`
                await tx`select pg_sleep(0.01)`
                return { u: u.id, seen: ids(await tx`select id from bd_enquiries`) }
              })
            }),
          )
          for (const r of results) expect(r.seen, r.u).toEqual(expected[r.u])
        } finally {
          await pool.end()
        }
      })

      it("a nested savepoint keeps the context; a rolled-back savepoint does not drop it", async () => {
        const seen = await as(USERS.e1.id, async (tx) => {
          await tx.unsafe("savepoint s1")
          await tx`select 1`
          await tx.unsafe("rollback to savepoint s1")
          return ids(await tx`select id from bd_enquiries`)
        })
        expect(seen).toEqual([d.en1])
      })
    })
  })
}
