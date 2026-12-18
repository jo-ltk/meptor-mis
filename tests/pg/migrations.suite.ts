import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { is } from "drizzle-orm"
import { PgTable, getTableConfig } from "drizzle-orm/pg-core"
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import * as schema from "@/db/schema"
import { ownerClient, part2Sql, resetSchema } from "./env"

const migrationsDir = path.resolve(process.cwd(), "drizzle")
const journal = JSON.parse(fs.readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8")) as {
  entries: { idx: number; tag: string }[]
}
const tables = (Object.values(schema) as unknown[]).filter((v): v is PgTable => is(v, PgTable)).map((t) => getTableConfig(t))
const BD = "bd\\_%"

export function migrationSuite() {
  describe("PostgreSQL migrations (real server)", () => {
    const owner = ownerClient(2)
    afterAll(async () => {
      await owner.end()
    })

    it("reports the actual PostgreSQL server version", async () => {
      const [r] = await owner`select version() as v, current_setting('server_version_num')::int as n`
      console.log(`[pg] server: ${String(r.v).split(",")[0]}`)
      expect(r.n).toBeGreaterThanOrEqual(140000)
    })

    it("fresh database: every migration applies cleanly", async () => {
      await resetSchema(owner)
      await migrate(drizzle(owner, { schema }), { migrationsFolder: migrationsDir })
      await owner.unsafe(part2Sql())
      const [{ n }] = await owner`select count(*)::int as n from drizzle.__drizzle_migrations`
      expect(n).toBe(journal.entries.length)
    })

    it("journal, SQL files and applied history agree", () => {
      const files = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .map((f) => f.replace(/\.sql$/, ""))
        .sort()
      expect(journal.entries.map((e) => e.tag).sort()).toEqual(files)
      expect(journal.entries.map((e) => e.idx)).toEqual(journal.entries.map((_, i) => i))
    })

    it("migrating again is a no-op", async () => {
      await migrate(drizzle(owner, { schema }), { migrationsFolder: migrationsDir })
      const [{ n }] = await owner`select count(*)::int as n from drizzle.__drizzle_migrations`
      expect(n).toBe(journal.entries.length)
    })

    it("tables and columns match the Drizzle schema", async () => {
      for (const t of tables) {
        const cols = await owner`select column_name from information_schema.columns where table_schema='public' and table_name=${t.name}`
        expect(cols.map((c) => c.column_name).sort(), t.name).toEqual(t.columns.map((c) => c.name).sort())
      }
    })

    it("foreign keys, unique constraints and indexes exist", async () => {
      for (const t of tables) {
        const [{ fk }] =
          await owner`select count(*)::int as fk from pg_constraint where contype='f' and conrelid = ${`public."${t.name}"`}::regclass`
        expect(fk, `${t.name} foreign keys`).toBe(t.foreignKeys.length)
        const idx = new Set(
          (await owner`select indexname from pg_indexes where schemaname='public' and tablename=${t.name}`).map((r) => r.indexname),
        )
        for (const i of t.indexes) expect(idx.has(i.config.name!), `${t.name}.${i.config.name}`).toBe(true)
        for (const u of t.uniqueConstraints) expect(idx.has(u.getName()!), `${t.name} unique ${u.getName()}`).toBe(true)
      }
    })

    it("financial amounts are exact integers (bigint), never floating point", async () => {
      const rows =
        await owner`select table_name, column_name, data_type from information_schema.columns where table_schema='public' and table_name like ${BD} and column_name like '%amount%'`
      expect(rows.length).toBeGreaterThanOrEqual(5)
      for (const r of rows) expect(r.data_type, `${r.table_name}.${r.column_name}`).toBe("bigint")
      const floats =
        await owner`select 1 from information_schema.columns where table_schema='public' and table_name like ${BD} and data_type in ('real','double precision')`
      expect(floats).toHaveLength(0)
    })

    it("timestamps are timestamptz and keep the instant across session time zones", async () => {
      const bad =
        await owner`select table_name, column_name from information_schema.columns where table_schema='public' and table_name like ${BD} and data_type = 'timestamp without time zone'`
      expect(bad).toHaveLength(0)
      const instants = await owner.begin(async (tx) => {
        const out: string[] = []
        for (const tz of ["UTC", "Asia/Kolkata", "America/New_York"]) {
          await tx.unsafe(`set local time zone '${tz}'`)
          const [r] = await tx`select extract(epoch from '2026-01-01T00:00:00+05:30'::timestamptz)::text as e`
          out.push(r.e)
        }
        return out
      })
      expect(new Set(instants).size).toBe(1)
    })

    it("constraints reject bad data (unique, foreign key)", async () => {
      const result = await owner
        .begin(async (tx) => {
          const [c] =
            await tx`insert into bd_companies (name, organisation_id) values ('Mig Co', '00000000-0000-4000-8000-000000000001') returning id`
          await tx.unsafe("savepoint a")
          await expect(
            tx`insert into bd_enquiries (company_id, enquiry_date, organisation_id) values (gen_random_uuid(), '2026-01-01', '00000000-0000-4000-8000-000000000001')`,
          ).rejects.toMatchObject({ code: "23503" })
          await tx.unsafe("rollback to savepoint a")
          await tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key, reference, organisation_id) values (${c.id}, '2026-01-01', 100, 'INR', 'k1', 'REF-1', '00000000-0000-4000-8000-000000000001')`
          await tx.unsafe("savepoint b")
          await expect(
            tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key, reference, organisation_id) values (${c.id}, '2026-01-01', 100, 'INR', 'k2', 'REF-1', '00000000-0000-4000-8000-000000000001')`,
          ).rejects.toMatchObject({ code: "23505" })
          await tx.unsafe("rollback to savepoint b")
          await expect(
            tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key, organisation_id) values (${c.id}, '2026-01-01', 100, 'INR', 'k1', '00000000-0000-4000-8000-000000000001')`,
          ).rejects.toMatchObject({ code: "23505" })
          throw new Error("rollback")
        })
        .catch((e: Error) => e.message)
      expect(result).toBe("rollback")
    })

    it("CHECK constraints reject zero/negative money, malformed currency and unreconciled quotation totals (0010)", async () => {
      const codes = await owner
        .begin(async (tx) => {
          const [c] =
            await tx`insert into bd_companies (name, organisation_id) values ('Check Co', '00000000-0000-4000-8000-000000000001') returning id`
          const [e] =
            await tx`insert into bd_enquiries (company_id, enquiry_date, organisation_id) values (${c.id}, '2026-01-01', '00000000-0000-4000-8000-000000000001') returning id`
          const out: string[] = []
          const attempt = async (q: () => Promise<unknown>) => {
            await tx.unsafe("savepoint s")
            try {
              await q()
              out.push("ok")
            } catch (err) {
              out.push(String((err as { code?: string }).code))
            }
            await tx.unsafe("rollback to savepoint s")
          }
          await attempt(
            () =>
              tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key, organisation_id) values (${c.id}, '2026-01-01', 0, 'INR', 'z0', '00000000-0000-4000-8000-000000000001')`,
          )
          await attempt(
            () =>
              tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key, organisation_id) values (${c.id}, '2026-01-01', -5, 'INR', 'z1', '00000000-0000-4000-8000-000000000001')`,
          )
          await attempt(
            () =>
              tx`insert into bd_payments (company_id, payment_date, amount_minor, currency, idempotency_key, organisation_id) values (${c.id}, '2026-01-01', 5, 'inr', 'z2', '00000000-0000-4000-8000-000000000001')`,
          )
          await attempt(
            () =>
              tx`insert into bd_quotations (quote_number, company_id, enquiry_id, quote_date, amount_minor, subtotal_minor, discount_minor, tax_minor, currency, organisation_id) values ('Q-BAD', ${c.id}, ${e.id}, '2026-01-01', 1000, 900, 0, 0, 'INR', '00000000-0000-4000-8000-000000000001')`,
          )
          await attempt(
            () =>
              tx`insert into bd_quotations (quote_number, company_id, enquiry_id, quote_date, amount_minor, subtotal_minor, discount_minor, tax_minor, currency, organisation_id) values ('Q-OK', ${c.id}, ${e.id}, '2026-01-01', 1180, 1000, 0, 180, 'INR', '00000000-0000-4000-8000-000000000001')`,
          )
          const [q] =
            await tx`insert into bd_quotations (quote_number, company_id, enquiry_id, quote_date, amount_minor, subtotal_minor, currency, organisation_id) values ('Q-OK2', ${c.id}, ${e.id}, '2026-01-01', 1000, 1000, 'INR', '00000000-0000-4000-8000-000000000001') returning id`
          await attempt(
            () =>
              tx`insert into bd_quotation_items (quotation_id, line_no, description, quantity_milli, unit_price_minor, discount_minor, tax_rate_bp, gross_minor, tax_minor, total_minor, organisation_id) values (${q.id}, 1, 'x', 1000, 1000, 0, 0, 1000, 0, 999, '00000000-0000-4000-8000-000000000001')`,
          )
          await attempt(
            () =>
              tx`insert into bd_quotation_items (quotation_id, line_no, description, quantity_milli, unit_price_minor, discount_minor, tax_rate_bp, gross_minor, tax_minor, total_minor, organisation_id) values (${q.id}, 1, 'x', 1000, 1000, 2000, 0, 1000, 0, -1000, '00000000-0000-4000-8000-000000000001')`,
          )
          await attempt(
            () =>
              tx`insert into bd_quotation_items (quotation_id, line_no, description, quantity_milli, unit_price_minor, discount_minor, tax_rate_bp, gross_minor, tax_minor, total_minor, organisation_id) values (${q.id}, 1, 'x', 1000, 1000, 0, 1800, 1000, 180, 1180, '00000000-0000-4000-8000-000000000001')`,
          )
          throw Object.assign(new Error("rollback"), { out })
        })
        .catch((err: Error & { out?: string[] }) => err.out)
      expect(codes).toEqual(["23514", "23514", "23514", "23514", "ok", "23514", "23514", "ok"])
    })

    it("upgrade 0009 → 0010 keeps existing single-amount quotations unchanged (subtotal = amount, no items)", async () => {
      const tmp9 = fs.mkdtempSync(path.join(os.tmpdir(), `meptor-mig9-${process.pid}-`))
      fs.cpSync(migrationsDir, tmp9, { recursive: true })
      const j = JSON.parse(fs.readFileSync(path.join(tmp9, "meta/_journal.json"), "utf8"))
      j.entries = j.entries.filter((e: { idx: number }) => e.idx <= 9)
      fs.writeFileSync(path.join(tmp9, "meta/_journal.json"), JSON.stringify(j))
      try {
        await resetSchema(owner)
        await migrate(drizzle(owner, { schema }), { migrationsFolder: tmp9 })
        const [c] = await owner`insert into bd_companies (name) values ('Legacy Co') returning id`
        const [e] = await owner`insert into bd_enquiries (company_id, enquiry_date) values (${c.id}, '2026-01-01') returning id`
        await owner`insert into bd_quotations (quote_number, company_id, enquiry_id, quote_date, description, amount_minor, currency) values ('Q-LEGACY', ${c.id}, ${e.id}, '2026-01-01', 'Legacy scope', 123456, 'INR')`
        await migrate(drizzle(owner, { schema }), { migrationsFolder: migrationsDir })
        const [q] =
          await owner`select amount_minor, subtotal_minor, discount_minor, tax_minor, description from bd_quotations where quote_number = 'Q-LEGACY'`
        expect(q).toMatchObject({
          amount_minor: "123456",
          subtotal_minor: "123456",
          discount_minor: "0",
          tax_minor: "0",
          description: "Legacy scope",
        })
        const [{ n }] = await owner`select count(*)::int as n from bd_quotation_items`
        expect(n).toBe(0)
      } finally {
        fs.rmSync(tmp9, { recursive: true, force: true })
        await resetSchema(owner)
        await migrate(drizzle(owner, { schema }), { migrationsFolder: migrationsDir })
        await owner.unsafe(part2Sql())
      }
    })

    it("a failed transaction leaves no rows behind (rollback)", async () => {
      await owner
        .begin(async (tx) => {
          await tx`insert into bd_companies (name) values ('Rolled back Co')`
          throw new Error("boom")
        })
        .catch(() => {})
      const [{ n }] = await owner`select count(*)::int as n from bd_companies where name = 'Rolled back Co'`
      expect(n).toBe(0)
    })

    describe("upgrade from the previously supported schema (0000-0001)", () => {
      let tmp: string
      beforeAll(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), `meptor-mig-${process.pid}-`))
        fs.cpSync(migrationsDir, tmp, { recursive: true })
        const j = JSON.parse(fs.readFileSync(path.join(tmp, "meta/_journal.json"), "utf8"))
        j.entries = j.entries.filter((e: { idx: number }) => e.idx <= 1)
        fs.writeFileSync(path.join(tmp, "meta/_journal.json"), JSON.stringify(j))
      })
      afterAll(() => {
        if (tmp) fs.rmSync(tmp, { recursive: true, force: true })
      })

      it("preserves existing data and adds Business Development tables with RLS and policies", async () => {
        await resetSchema(owner)
        await migrate(drizzle(owner, { schema }), { migrationsFolder: tmp })
        expect(await owner`select 1 from information_schema.tables where table_schema='public' and table_name='bd_companies'`).toHaveLength(
          0,
        )
        await owner`insert into "user" (id, name, email, role) values ('old-u','Old','old@example.com','manager')`
        await owner`insert into settings (key, value) values ('upgrade-probe', '{"v":1}'::jsonb)`
        await migrate(drizzle(owner, { schema }), { migrationsFolder: migrationsDir })
        await owner.unsafe(part2Sql())
        const [u] = await owner`select role from "user" where id = 'old-u'`
        expect(u.role).toBe("manager")
        const [{ n }] = await owner`select count(*)::int as n from settings where key = 'upgrade-probe'`
        expect(n).toBe(1)
        const noRls =
          await owner`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relname like ${BD} and relkind='r' and not relrowsecurity`
        expect(noRls).toHaveLength(0)
        const [{ p }] = await owner`select count(*)::int as p from pg_policies where schemaname='public'`
        expect(p).toBeGreaterThanOrEqual(30)
      })
    })
  })
}
