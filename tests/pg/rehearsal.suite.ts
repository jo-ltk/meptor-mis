/**
 * Production upgrade rehearsal (0014 -> 0016) on the disposable test database.
 *
 * Production is recorded at migration 0014. This suite rebuilds that state in an isolated database (migrations 0000-0014,
 * grants applied with the REAL docs/production/03-grants-after-migration.sql), seeds representative records, snapshots them,
 * applies the pending migrations (0015, 0016), re-runs the grants script and proves: old rows are byte-for-byte intact,
 * the new columns are null, consultant_budgets exists with RLS and four policies, the restricted runtime role can use it
 * through the verified identity, and a second migrate is a no-op.
 *
 * It is NOT a restore of a production backup: no production data or credentials are touched or available here.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { SignJWT } from "jose"
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { afterAll, describe, expect, it } from "vitest"
import * as schema from "@/db/schema"
import { appClient, ownerClient, part2Sql, resetSchema } from "./env"
import { seedBusinessData, USERS } from "./seed"

const migrationsDir = path.resolve(process.cwd(), "drizzle")
const journal = JSON.parse(fs.readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8")) as {
  entries: { idx: number; tag: string }[]
}
const PROD_IDX = 14 // production is recorded at 0014_lead_archive
const DENIED = { code: "42501" }

/** The real production grants script. Supabase-only roles (anon/authenticated) do not exist on a plain server; only those two statements are dropped then. */
async function runGrantsScript(owner: ReturnType<typeof ownerClient>) {
  let sql = fs.readFileSync(path.resolve(process.cwd(), "docs/production/03-grants-after-migration.sql"), "utf8")
  const [{ n }] = await owner`select count(*)::int as n from pg_roles where rolname in ('anon','authenticated')`
  const supabaseRoles = Number(n) === 2
  if (!supabaseRoles)
    sql = sql
      .split("\n")
      .filter((l) => !/^REVOKE ALL ON ALL (TABLES|SEQUENCES) IN SCHEMA public FROM anon, authenticated;/.test(l))
      .join("\n")
  await owner.unsafe(sql)
  return { supabaseRoles }
}

export function rehearsalSuite() {
  describe("Production upgrade rehearsal: 0014 -> 0016 (isolated database, grants script, restricted roles)", () => {
    const owner = ownerClient(2)
    const app = appClient(3)
    const key = randomBytes(32)
    const dbOf = () => drizzle(owner, { schema })
    type Tx = Parameters<Parameters<typeof app.begin>[1]>[0]
    const as = <T>(userId: string, fn: (tx: Tx) => Promise<T>) =>
      app.begin(async (tx) => {
        const now = Math.floor(Date.now() / 1000)
        const token = await new SignJWT({ org_id: "00000000-0000-4000-8000-000000000001" })
          .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: "pg-rehearsal" })
          .setIssuer("meptor-mis")
          .setAudience("meptor-mis-db")
          .setSubject(userId)
          .setIssuedAt(now)
          .setExpirationTime(now + 120)
          .sign(key)
        await tx`select set_config('app.identity_token', ${token}, true)`
        return fn(tx)
      }) as Promise<T>

    let tmp = ""
    let before: Record<string, string> = {}
    const tables = [
      "user",
      "leads",
      "hr_service_leads",
      "lead_stage_events",
      "income_entries",
      "income_payments",
      "targets",
      "settings",
      "bd_companies",
      "bd_enquiries",
      "bd_quotations",
      "bd_work_orders",
      "bd_invoices",
      "bd_payments",
      "bd_payment_allocations",
    ]
    /** Content fingerprint of every row (stable text per row, hashed) so a changed value, not just a count, is detected. Only the pre-0015/0016 columns are compared. */
    const fingerprint = async (t: string, cols: string) => {
      const [r] = await owner.unsafe(
        `select count(*)::int as n, coalesce(md5(string_agg(md5(row(${cols})::text), ',' order by md5(row(${cols})::text))), '') as h from public."${t}"`,
      )
      return `${r.n}:${r.h}`
    }
    const COLS: Record<string, string> = {}
    const snapshot = async () => {
      const out: Record<string, string> = {}
      for (const t of tables) {
        if (!COLS[t]) {
          // the column set at 0014 (read before the upgrade), so new 0016 columns are excluded from the comparison
          const cols =
            await owner`select column_name from information_schema.columns where table_schema='public' and table_name=${t} order by ordinal_position`
          COLS[t] = cols.map((c) => `"${c.column_name}"`).join(", ")
        }
        out[t] = await fingerprint(t, COLS[t])
      }
      return out
    }

    afterAll(async () => {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
      // leave the disposable database fully migrated for the suites that follow
      await resetSchema(owner)
      await migrate(dbOf(), { migrationsFolder: migrationsDir })
      await owner.unsafe(part2Sql())
      await Promise.allSettled([owner.end(), app.end()])
    })

    it("builds the production state: migrations 0000-0014 only, with the production grants script applied", async () => {
      expect(journal.entries.at(-1)!.idx).toBeGreaterThan(PROD_IDX) // the branch carries migrations beyond production
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), `meptor-rehearsal-${process.pid}-`))
      fs.cpSync(migrationsDir, tmp, { recursive: true })
      const j = JSON.parse(fs.readFileSync(path.join(tmp, "meta/_journal.json"), "utf8"))
      j.entries = j.entries.filter((e: { idx: number }) => e.idx <= PROD_IDX)
      fs.writeFileSync(path.join(tmp, "meta/_journal.json"), JSON.stringify(j))
      await resetSchema(owner)
      await migrate(dbOf(), { migrationsFolder: tmp })
      const [{ n }] = await owner`select count(*)::int as n from drizzle.__drizzle_migrations`
      expect(n).toBe(PROD_IDX + 1)
      expect(
        await owner`select 1 from information_schema.tables where table_schema='public' and table_name='consultant_budgets'`,
      ).toHaveLength(0)
      expect(
        await owner`select 1 from information_schema.columns where table_name='hr_service_leads' and column_name='consultation_status'`,
      ).toHaveLength(0)
      await runGrantsScript(owner)
    })

    it("seeds production-like records: recruitment leads (incl. archived), income with payments, targets, Business Development", async () => {
      await seedBusinessData(owner) // users, BD companies/enquiries/quotations/work orders/invoices/payments/allocations
      const [stg] =
        await owner`insert into stage_definitions (lead_type, key, label, rank, category) values ('hr_service','reh_new','Reh new',1,'open') returning id`
      const [won] =
        await owner`insert into stage_definitions (lead_type, key, label, rank, category) values ('hr_service','reh_won','Reh converted',2,'won') returning id`
      const [src] = await owner`insert into lead_sources (name) values ('Rehearsal source') returning id`
      const [l1] =
        await owner`insert into leads (lead_type, name, enquiry_date, stage_id, source_id, platform, notes) values ('hr_service','Legacy HR client','2026-09-01',${won.id},${src.id},'google','legacy note') returning id`
      await owner`insert into hr_service_leads (lead_id, service_type, consultation_date, conversion_status) values (${l1.id},'Payroll','2026-09-05','Converted')`
      await owner`insert into lead_stage_events (lead_id, stage_id, event_source, event_date) values (${l1.id}, ${won.id}, 'confirmed', '2026-09-20')`
      await owner`insert into leads (lead_type, name, enquiry_date, stage_id, platform, archived_at) values ('candidate','Archived candidate','2026-08-01',${stg.id},'meta', now())`
      const [inc] =
        await owner`insert into income_entries (external_id, income_date, income_type, status, amount, currency) values ('REH-INC-1','2026-09-20','hr_service','Paid',50000,'INR') returning id`
      await owner`insert into income_payments (income_entry_id, payment_date, amount, currency, dedupe_key) values (${inc.id},'2026-09-21',50000,'INR','reh-1')`
      await owner`insert into targets (period_type, period_start, income_type, target_amount, currency) values ('month','2026-09-01','hr_service',100000,'INR')`
      await owner`insert into settings (key, value) values ('rehearsal-probe','{"keep":true}'::jsonb)`
      before = await snapshot()
      for (const t of tables) expect(before[t].startsWith("0:"), `${t} has rows`).toBe(false)
    })

    it("applies the pending migrations in order (0015, 0016) and records them", async () => {
      await migrate(dbOf(), { migrationsFolder: migrationsDir })
      const [{ n }] = await owner`select count(*)::int as n from drizzle.__drizzle_migrations`
      expect(n).toBe(journal.entries.length)
      expect(journal.entries.slice(PROD_IDX + 1).map((e) => e.tag)).toEqual([
        "0015_bd_invoice_corrections",
        "0016_client_mis",
        "0017_organisation_foundation",
        "0018_session_active_org",
        "0019_organisation_backfill",
        "0020_tenant_rls_isolation",
        "0021_remove_org_fallback_and_defaults",
        "0022_organisation_invitations",
        "0023_organisation_integrations",
        "0024_organisation_invitations_permissive_rls",
        "0025_subscription_billing",
        "0026_organisation_onboarding_functions",
        "0027_organisation_integrations_permissive_rls",
        "0028_webhook_privileged_functions",
        "0029_platform_admin_privileged_functions",
        "0030_billing_tables_rls_and_least_privilege",
        "0031_revoke_public_security_definer_execute",
        "0032_app_rate_limits",
        "0033_subscription_current_uniqueness",
        "0034_webhook_apply_subscription_charged_update_period",
        "0035_org_scoped_config_uniqueness",
        "0036_keyset_pagination_indexes",
        "0037_seed_organisation_defaults_function",
        "0038_org_scoped_business_keys_and_settings",
        "0039_user_directory_tenant_scope",
        "0040_foreign_key_lookup_indexes",
        "0041_organisation_invitations_one_pending_per_email",
        "0042_member_organisation_count",
        "0043_dashboard_preferences",
        "0044_organisation_licences",
        "0045_demo_request_idempotency",
        "0046_demo_requests_resend_outbox",
        "0047_org_member_role_rls",
        "0048_add_member_function",
        "0049_ad_spend",
        "0050_reporting_query_indexes",
        "0051_ai_enabled_default_off",
        "0052_recruitment_vacancies_submissions",
        "0053_org_team_members_listing",
      ])
    })

    it("re-runs the production grants script after the migration", async () => {
      const r = await runGrantsScript(owner)
      console.log(
        `[rehearsal] grants script applied; Supabase roles anon/authenticated present: ${r.supabaseRoles} (their REVOKE statements are skipped when absent)`,
      )
    })

    it("every pre-existing row is intact (count and content hash per table)", async () => {
      expect(await snapshot()).toEqual(before)
    })

    it("new columns exist and are null for old rows; old rows keep working defaults", async () => {
      const [h] =
        await owner`select consultation_status, commercial_details, proposal_agreement_status, follow_up_status, service_type, conversion_status from hr_service_leads`
      expect(h).toMatchObject({
        consultation_status: null,
        commercial_details: null,
        proposal_agreement_status: null,
        follow_up_status: null,
        service_type: "Payroll",
        conversion_status: "Converted",
      })
      const [t] = await owner`select shortfall_reason, improvement_suggestion from targets`
      expect(t).toMatchObject({ shortfall_reason: null, improvement_suggestion: null })
      const [i] = await owner`select consultant_id from income_entries`
      expect(i.consultant_id).toBeNull()
    })

    it("consultant_budgets: table, constraints, RLS enabled, four policies, indexes, grants", async () => {
      const [c] =
        await owner`select relrowsecurity as rls, (select tableowner from pg_tables where tablename='consultant_budgets') as owner from pg_class where relname='consultant_budgets' and relkind='r'`
      expect(c.rls).toBe(true)
      expect(c.owner).toBe("meptor_migrator")
      const pol = await owner`select cmd from pg_policies where schemaname='public' and tablename='consultant_budgets' order by cmd`
      expect(pol.map((p) => p.cmd)).toEqual(["ALL", "DELETE", "INSERT", "SELECT", "UPDATE"])
      const fks =
        await owner`select confrelid::regclass::text as t from pg_constraint where contype='f' and conrelid='public.consultant_budgets'::regclass order by 1`
      expect(fks.map((f) => f.t)).toEqual(['"user"', '"user"', "organisations"])
      const [g] =
        await owner`select has_table_privilege('meptor_app','public.consultant_budgets','SELECT') s, has_table_privilege('meptor_app','public.consultant_budgets','INSERT') i,
        has_table_privilege('meptor_app','public.consultant_budgets','UPDATE') u, has_table_privilege('meptor_app','public.consultant_budgets','DELETE') d,
        has_table_privilege('meptor_app','public.consultant_budgets','TRUNCATE') t, has_table_privilege('meptor_auth','public.consultant_budgets','SELECT') a`
      expect(g).toEqual({ s: true, i: true, u: true, d: true, t: false, a: false })
      const noRls =
        await owner`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity`
      expect(noRls.map((r) => r.relname).sort()).toEqual(["billing_webhook_events", "identity_verification_keys", "subscription_plans"]) // 04-verify.sql check 2: privilege-protected / platform-global, no RLS by design. billing_events now RLS-isolated (P9-DB-001); billing_webhook_events least-privilege (P9-DB-003); subscription_plans global catalogue + least-privilege (P9-DB-004).
      const owners = await owner`select distinct tableowner from pg_tables where schemaname='public'`
      expect(owners.map((o) => o.tableowner)).toEqual(["meptor_migrator"]) // 04-verify.sql check 3
      const keyRead =
        await owner`select has_table_privilege('meptor_app','public.identity_verification_keys','SELECT') a, has_table_privilege('meptor_auth','public.identity_verification_keys','SELECT') b`
      expect(keyRead[0]).toEqual({ a: false, b: false })
      const bdDelete =
        await owner`select tablename from pg_tables where schemaname='public' and tablename like 'bd\\_%' and has_table_privilege('meptor_app', format('public.%I', tablename), 'DELETE')`
      expect(bdDelete).toHaveLength(0) // 04-verify.sql check 6
    })

    it("runtime role through the verified identity: old data readable, client features usable, permissions enforced", async () => {
      await owner`insert into identity_verification_keys (key_id, secret) values ('pg-rehearsal', ${key})`
      // old records are still reachable by the restricted role, per role
      expect(await as(USERS.manager.id, (tx) => tx`select id from leads where name = 'Legacy HR client'`)).toHaveLength(1)
      expect(await as(USERS.viewer.id, (tx) => tx`select id from income_entries where external_id = 'REH-INC-1'`)).toHaveLength(1)
      expect((await as(USERS.admin.id, (tx) => tx`select count(*)::int as n from bd_invoices`))[0].n).toBeGreaterThan(0)
      // admin / manager use the new table and new columns; viewer is read-only; employee and banned see nothing
      await as(
        USERS.manager.id,
        (tx) =>
          tx`insert into consultant_budgets (organisation_id, consultant_id, period_start, currency, budget_amount, feedback) values ('00000000-0000-4000-8000-000000000001', ${USERS.e1.id}, '2026-11-01', 'INR', 1000, 'ok')`,
      )
      await as(USERS.admin.id, (tx) => tx`update hr_service_leads set consultation_status = 'Completed' where service_type = 'Payroll'`)
      await as(
        USERS.manager.id,
        (tx) =>
          tx`update targets set shortfall_reason = 'Fewer leads', improvement_suggestion = 'More ads' where income_type = 'hr_service'`,
      )
      await as(USERS.manager.id, (tx) => tx`update income_entries set consultant_id = ${USERS.e1.id} where external_id = 'REH-INC-1'`)
      expect(await as(USERS.viewer.id, (tx) => tx`select id from consultant_budgets`)).toHaveLength(1)
      await expect(
        as(
          USERS.viewer.id,
          (tx) => tx`insert into consultant_budgets (consultant_id, period_start, currency) values (${USERS.e1.id}, '2026-12-01', 'INR')`,
        ),
      ).rejects.toMatchObject(DENIED)
      expect(await as(USERS.e1.id, (tx) => tx`select id from consultant_budgets`)).toHaveLength(0)
      expect(await as(USERS.banned.id, (tx) => tx`select id from consultant_budgets`)).toHaveLength(0)
      await expect(app`select count(*) from consultant_budgets`).resolves.toBeTruthy() // no token: RLS yields no rows, not an error
      expect((await app`select count(*)::int as n from consultant_budgets`)[0].n).toBe(0)
      await expect(app`truncate consultant_budgets`).rejects.toBeTruthy()
      await expect(app`select * from identity_verification_keys`).rejects.toMatchObject(DENIED)
    })

    it("running the migrations again is a no-op and the grants script is idempotent", async () => {
      await migrate(dbOf(), { migrationsFolder: migrationsDir })
      await runGrantsScript(owner)
      const [{ n }] = await owner`select count(*)::int as n from drizzle.__drizzle_migrations`
      expect(n).toBe(journal.entries.length)
    })
  })
}
