/**
 * EXPLAIN proof for the two hottest staff queries on a seeded table (40,000 leads over 2 organisations):
 * the duplicate phone/e-mail check that runs inside every candidate/employer save, and the keyset list page.
 * A sequential scan here would make every save slower as the organisation grows. Runs on PGlite (real PostgreSQL planner).
 */
import { PGlite } from "@electric-sql/pglite"
import { sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { runMigrations, ensureDefaults } from "@/db/bootstrap"
import * as s from "@/db/schema"
import type { Db } from "@/db"
import { emailKeySql, phoneKeySql } from "@/lib/contact-keys"
import { ensureTestOrganisation, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b9"
let client: PGlite
let db: Db
let stageId = 0

async function plan(query: ReturnType<typeof sql>): Promise<string> {
  const res = (await db.execute(sql`explain (format text) ${query}`)) as unknown as { rows: Record<string, string>[] }
  return res.rows.map((r) => Object.values(r)[0]).join("\n")
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestOrganisation(db)
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Explain Org B", slug: "explain-org-b" })
  const [st] = await db
    .insert(s.stageDefinitions)
    .values({ organisationId: TEST_ORG_ID, leadType: "candidate", key: "explain_c", label: "New", rank: 1, category: "open" })
    .returning({ id: s.stageDefinitions.id })
  stageId = st.id
  for (const org of [TEST_ORG_ID, ORG_B])
    await db.execute(sql`
      insert into leads (organisation_id, lead_type, name, phone, email, enquiry_date, stage_id)
      select ${org}::uuid, (array['candidate','employer','hr_service'])[1 + (g % 3)], 'Lead ' || g,
             '+91 ' || (9000000000 + g)::text, 'p' || g || '@example.com',
             date '2024-01-01' + (g % 700), ${stageId}
      from generate_series(1, 20000) g`)
  await db.execute(sql`analyze leads`)
}, 120_000)
afterAll(async () => client?.close())

describe("hot paths use their indexes at 40k rows", () => {
  it("duplicate phone check seeks the expression index (no sequential scan)", async () => {
    const p = await plan(sql`select id from leads where organisation_id = ${TEST_ORG_ID} and lead_type = 'candidate' and phone is not null and ${phoneKeySql(s.leads.phone)} = '9000000042' limit 5`)
    console.info("[explain] duplicate phone\n" + p)
    expect(p).not.toMatch(/Seq Scan on leads/)
    expect(p).toMatch(/Index/)
  })

  it("duplicate e-mail check seeks the expression index", async () => {
    const p = await plan(sql`select id from leads where organisation_id = ${TEST_ORG_ID} and lead_type = 'candidate' and email is not null and ${emailKeySql(s.leads.email)} = 'p42@example.com' limit 5`)
    console.info("[explain] duplicate email\n" + p)
    expect(p).not.toMatch(/Seq Scan on leads/)
    expect(p).toMatch(/Index/)
  })

  it("list page (organisation + type, newest first, 51 rows) uses the composite index", async () => {
    const p = await plan(sql`select id from leads where organisation_id = ${TEST_ORG_ID} and lead_type = 'candidate' and archived_at is null order by enquiry_date desc, id desc limit 51`)
    console.info("[explain] list page\n" + p)
    expect(p).not.toMatch(/Seq Scan on leads/)
  })
})
