/**
 * Every security rule asks "who is this" once per query, not once per row. A bare app_...() call in a policy runs for each row, and each
 * one verifies the signed identity again: 1,000 leads took seconds and 4,500 hit the 25 s statement limit. `(SELECT app_...())` runs once.
 * PGlite skips the policies (superuser) but stores them, so their shape can be checked here; tests/pg/large-data.pg.test.ts times them.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, expect, it } from "vitest"
import type { Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"

let client: PGlite
beforeAll(async () => {
  client = new PGlite()
  await runMigrations(drizzle({ client }) as unknown as Db, "pglite")
}, 120_000)
afterAll(() => client.close())

const policies = async () =>
  (
    await client.query<{ name: string; rule: string }>(
      `select c.relname || '.' || p.polname as name,
         concat_ws(' ', pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) as rule
       from pg_policy p join pg_class c on c.oid = p.polrelid order by 1`,
    )
  ).rows

it("no policy calls an argument-free app_ function per row (write `(SELECT app_...())`)", async () => {
  const all = await policies()
  expect(all.length).toBeGreaterThan(200)
  expect(all.filter((p) => /(?<!SELECT (?:public\.)?)\bapp_[a-z_]+\(\)/.test(p.rule)).map((p) => p.name)).toEqual([])
})

it("the rules still name the same checks", async () => {
  const rule = Object.fromEntries((await policies()).map((p) => [p.name, p.rule.replace(/\s+/g, " ")]))
  expect(rule["leads.leads_verified_select"]).toMatch(/app_reads_all\(\)/)
  expect(rule["user.user_directory_select"]).toMatch(/app_is_org_member\(id, /)
})
