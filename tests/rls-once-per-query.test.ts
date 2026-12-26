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
    await client.query<{ name: string; reads: boolean; rule: string }>(
      `select c.relname || '.' || p.polname as name, p.polcmd = 'r' as reads,
         concat_ws(' ', pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) as rule
       from pg_policy p join pg_class c on c.oid = p.polrelid order by 1`,
    )
  ).rows

it("no policy calls an argument-free app_ function per row (write `(SELECT app_...())`)", async () => {
  const all = await policies()
  expect(all.length).toBeGreaterThan(200)
  expect(all.filter((p) => /(?<!SELECT (?:public\.)?)\bapp_[a-z_]+\(\)/.test(p.rule)).map((p) => p.name)).toEqual([])
})

it("no rule for reading asks about each row whether it is the employee's (compare with their list: `id IN (SELECT app_my_...())`)", async () => {
  const reading = (await policies()).filter((p) => p.reads)
  expect(reading.filter((p) => /\bapp_assigned_[a-z]+\(/.test(p.rule)).map((p) => p.name)).toEqual([])
  expect(reading.filter((p) => /\bIN \( ?SELECT (public\.)?app_my_[a-z]+\(\)/.test(p.rule))).toHaveLength(12)
})

it("the planner is told that an employee's list is cheap and short: with its usual guess of 1,000 rows managers got slower plans", async () => {
  const lists = await client.query(`select procost, prorows from pg_proc where proname like 'app\\_my\\_%'`)
  expect(lists.rows).toEqual(Array(6).fill({ procost: 1, prorows: 1 }))
})

it("the rules still name the same checks", async () => {
  const rule = Object.fromEntries((await policies()).map((p) => [p.name, p.rule.replace(/\s+/g, " ")]))
  expect(rule["leads.leads_verified_select"]).toMatch(/app_reads_all\(\)/)
  // Read rules limit an employee to their own rows; the rules for writing still check the one row that is written.
  expect(rule["bd_quotations.bd_quotations_select"]).toMatch(
    /app_reads_all\(\).* OR .*app_is_employee\(\).* AND \(enquiry_id IN \( SELECT .*app_my_enquiries\(\)/,
  )
  expect(rule["bd_follow_ups.bd_follow_ups_insert"]).toMatch(/app_is_employee\(\).* AND .*app_assigned_enquiry\(enquiry_id\)/)
  expect(rule["user.user_directory_select"]).toMatch(/app_is_org_member\(id, /)
})
