/**
 * Speed and stability with a real amount of data, as the restricted role with Row-Level Security on. PGlite skips the security rules, so
 * the normal suite cannot see this: 4,500 leads used to hit the 25 s statement limit, and a 500-row import lost its connection.
 * The limits are generous on purpose (slow CI machines); the faults they guard against were 10 to 100 times above them.
 */
import { sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { closeDb, discardDbConnection, getDb } from "@/db"
import { ensureDefaults, runMigrations, withOwnerDb } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import { suggestMapping } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { organisationSteps } from "@/lib/organisation-context"
import { loadEngine } from "@/lib/reporting/load"
import { sha256 } from "@/lib/storage"
import { ensureVerified, ownerClient, ownerUrl, part2Sql } from "./env"

const ORG = "00000000-0000-4000-8000-00000000d001"
const USER = "large-data-admin"
const owner = ownerClient(1)
const asUser = <T,>(fn: Parameters<typeof withUserContext<T>>[2]) => withUserContext(USER, ORG, fn)
const timed = async <T,>(fn: () => Promise<T>) => {
  const start = performance.now()
  const value = await fn()
  return { value, ms: Math.round(performance.now() - start) }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function leads(n: number) {
  await owner`delete from leads where organisation_id = ${ORG}`
  await owner`
    insert into leads (organisation_id, lead_type, external_id, name, phone, email, enquiry_date, platform, stage_id)
    select ${ORG}, 'candidate', 'L-' || g, 'Lead ' || g, '9' || lpad(g::text, 9, '0'), 'l' || g || '@example.test', date '2026-01-01' + (g % 350), 'google',
      (select id from stage_definitions where organisation_id = ${ORG} and lead_type = 'candidate' order by sort_order limit 1)
    from generate_series(1, ${n}::int) g`
  await owner`
    insert into lead_stage_events (organisation_id, lead_id, stage_id, event_source, event_date)
    select organisation_id, id, stage_id, 'confirmed', enquiry_date from leads where organisation_id = ${ORG}`
  await owner.unsafe("analyze leads")
  await owner.unsafe("analyze lead_stage_events")
}

beforeAll(async () => {
  await ensureVerified()
  process.env.DATABASE_MIGRATION_URL = ownerUrl
  await withOwnerDb(async (db) => {
    await runMigrations(db, "postgres")
    await ensureDefaults(db)
  })
  await owner.unsafe(part2Sql())
  await owner`insert into identity_verification_keys (key_id, secret) values ('v1', decode(${process.env.DATABASE_IDENTITY_HMAC_KEY!}, 'hex'))
    on conflict (key_id) do update set secret = excluded.secret`
  await owner`insert into "user" (id, name, email, role) values (${USER}, 'Large Data', 'large-data@example.test', 'admin') on conflict do nothing`
  await owner`insert into organisations (id, name, slug, status) values (${ORG}, 'Large Data', 'large-data', 'active') on conflict do nothing`
  await owner`insert into organisation_members (organisation_id, user_id, role, is_default) values (${ORG}, ${USER}, 'owner', true) on conflict do nothing`
  await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category, sort_order)
    select ${ORG}, lead_type, key, label, rank, category, sort_order from stage_definitions d
    where organisation_id = (select organisation_id from stage_definitions where organisation_id <> ${ORG} limit 1)
      and not exists (select 1 from stage_definitions x where x.organisation_id = ${ORG})`
  await owner`insert into lead_sources (organisation_id, name, platform)
    select ${ORG}, name, platform from lead_sources
    where organisation_id = (select organisation_id from lead_sources where organisation_id <> ${ORG} limit 1)
      and not exists (select 1 from lead_sources x where x.organisation_id = ${ORG})`
})
afterAll(async () => {
  await owner`delete from leads where organisation_id = ${ORG}`
  await owner.end()
  await closeDb()
})

describe("reading", () => {
  for (const n of [1_000, 10_000, 100_000])
    it(`counts ${n.toLocaleString("en-IN")} leads quickly`, async () => {
      await leads(n)
      const { value, ms } = await timed(() => asUser((tx) => tx.execute(sql`select count(*)::int as n from leads`)))
      expect((value as unknown as { n: number }[])[0].n).toBe(n)
      console.log(`[speed] count of ${n} leads: ${ms} ms`)
      expect(ms).toBeLessThan(3_000)
    })

  it("loads the report data of 10,000 leads", async () => {
    await leads(10_000)
    const { ms } = await timed(() => asUser((tx) => loadEngine(tx)))
    console.log(`[speed] report data of 10000 leads: ${ms} ms`)
    expect(ms).toBeLessThan(10_000)
  })
})

describe("importing", () => {
  it("saves 1,000 rows while other requests keep getting answers", async () => {
    await leads(1_000)
    const head = ["external_id", "enquiry_date", "candidate_name", "phone"]
    const buffer = new TextEncoder().encode(
      [head.join(","), ...Array.from({ length: 1_000 }, (_, i) => `N-${i},01/11/2026,New ${i},88471${String(i).padStart(5, "0")}`)].join("\n"),
    )
    let importing = true
    const waits: number[] = []
    const failures: string[] = []
    const others = (async () => {
      while (importing) {
        await timed(() => asUser((tx) => tx.execute(sql`select 1`))).then((r) => waits.push(r.ms), (e: Error) => failures.push(e.message))
        await pause(100)
      }
    })()
    const steps = await organisationSteps(USER, ORG)
    const run = await timed(async () => {
      const { batchId } = await stageImport(steps, {
        dataType: "candidate", filename: "n.csv", storageKey: "k", buffer, fileHash: sha256(buffer) + Date.now(), sheetName: null,
        columnMap: suggestMapping("candidate", head), dateFormat: "DMY", defaultCurrency: null, reportingDate: "2026-12-24", userId: USER,
      })
      return commitBatch(steps, { batchId, userId: USER, applyUpdates: true })
    }).finally(() => (importing = false))
    await others
    console.log(`[speed] import of 1000 rows: ${run.ms} ms; slowest other request ${Math.max(...waits)} ms of ${waits.length}`)
    expect(run.value).toMatchObject({ inserted: 1_000, complete: true })
    expect(failures).toEqual([])
    expect(Math.max(...waits)).toBeLessThan(4_000)
  })
})

describe("a connection that is replaced while it works", () => {
  it("lets work that is making progress finish, however long it takes", async () => {
    const work = getDb().transaction(async (tx) => {
      for (let i = 0; i < 9; i++) await tx.execute(sql`select pg_sleep(1)`)
      return "finished"
    })
    const outcome = work.catch((e: Error) => `cut off: ${(e.cause as Error | undefined)?.message ?? e.message}`)
    await pause(500)
    discardDbConnection()
    expect(await getDb().execute(sql`select 1 as one`)).toHaveLength(1) // others go on at once, on a new connection
    expect(await outcome).toBe("finished")
  })

  it("still cuts off work that gives no sign of life", async () => {
    const start = Date.now()
    const outcome = getDb().transaction((tx) => tx.execute(sql`select pg_sleep(20)`)).then(() => "finished", () => "cut off")
    await pause(500)
    discardDbConnection()
    expect(await outcome).toBe("cut off")
    expect(Date.now() - start).toBeLessThan(12_000)
  })
})
