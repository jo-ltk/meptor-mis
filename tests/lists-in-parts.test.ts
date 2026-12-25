/** Vacancies and Income come from the server in parts: the parts follow the same rules as the screens. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { incomeQuery, incomeRows, openIncome } from "@/app/(app)/dashboard/income/income-rows"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import type { MisEngine } from "@/lib/reporting/engine"
import { employerChoices, vacanciesPageData } from "@/lib/recruitment/service"
import { inView, stepCounts, VACANCY_VIEWS, vacancyState } from "@/lib/recruitment/vacancy-view"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const OTHER_ORG = "00000000-0000-0000-0000-000000000002"
const OUTCOMES = ["pending", "selected", "joined", "rejected", "withdrawn"]
let client: PGlite
let db: Db
let employers: string[] = []

async function leads(organisationId: string, leadType: string, rows: Partial<typeof s.leads.$inferInsert>[]) {
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType)).limit(1)
  const values = rows.map((r) => ({ organisationId, leadType, name: "", enquiryDate: "2026-12-01", stageId: stage.id, ...r }))
  return (await db.insert(s.leads).values(values).returning({ id: s.leads.id })).map((r) => r.id)
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "parts", name: "Parts", email: "parts@example.com", role: "admin" })
  await ensureTestOrganisation(db, [], { id: OTHER_ORG, name: "Other Org", slug: "other-org" })
  employers = await leads(TEST_ORG_ID, "employer", [
    { name: "City Hospital", location: "Kochi" },
    { name: "City Hospital North" },
    { name: "Old Clinic", archivedAt: new Date() },
    ...Array.from({ length: 30 }, (_, i) => ({ name: `Employer ${String(i).padStart(2, "0")}` })),
  ])
  await leads(OTHER_ORG, "employer", [{ name: "City Hospital Elsewhere" }])
  const candidates = await leads(TEST_ORG_ID, "candidate", [
    ...Array.from({ length: 6 }, (_, i) => ({ name: `Candidate ${i}` })),
    { name: "Archived candidate", archivedAt: new Date() },
  ])
  const vacancies = await db
    .insert(s.vacancies)
    .values(
      Array.from({ length: 80 }, (_, i) => ({
        organisationId: TEST_ORG_ID,
        employerLeadId: employers[i % 4],
        title: i % 5 ? `Nurse ${i}` : `100% Driver ${i}`,
        positions: 1 + (i % 2),
        status: i % 7 === 0 ? "closed" : "open",
        openedDate: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`,
        updatedAt: new Date(Date.UTC(2026, 10, 1, 0, i)),
      })),
    )
    .returning()
  await db.insert(s.candidateSubmissions).values(
    vacancies.flatMap((v, i) =>
      candidates.slice(0, i % 4).concat(i % 3 ? [] : [candidates[6]]).map((candidateLeadId, n) => ({
        organisationId: TEST_ORG_ID,
        vacancyId: v.id,
        employerLeadId: v.employerLeadId,
        candidateLeadId,
        sharedDate: "2026-12-01",
        outcome: OUTCOMES[(i + n) % OUTCOMES.length],
      })),
    ),
  )
}, 120_000)

afterAll(async () => {
  setDbForTests(null as never)
  await client.close()
})

describe("vacancies", () => {
  it("counts and lists every tab by the rules the screen uses, in parts", async () => {
    const all = await vacanciesPageData(db, TEST_ORG_ID, { view: "all", show: 1000 })
    expect(all.vacancies).toHaveLength(80)
    const byId = new Map(all.vacancies.map((v) => [v.id, v]))
    for (const view of VACANCY_VIEWS) {
      const expected = all.pageIds.filter((id) => {
        const v = byId.get(id)!
        return inView(view, vacancyState(v, stepCounts(v.submissions)))
      })
      expect(expected.length, view).toBeGreaterThan(0)
      const first = await vacanciesPageData(db, TEST_ORG_ID, { view, show: 10 })
      expect(first.pageIds, view).toEqual(expected.slice(0, 10))
      expect(first.total, view).toBe(expected.length)
      // Rows sent plus the figures of the rest make up the whole.
      const sent = first.vacancies.filter((v) => inView(view, vacancyState(v, stepCounts(v.submissions)))).length
      expect(sent + first.rest.views[view], view).toBe(expected.length)
      expect(first.vacancies.length).toBeLessThan(80)
    }
  })

  it("searches titles and employers, and takes % as a plain character", async () => {
    const drivers = await vacanciesPageData(db, TEST_ORG_ID, { view: "all", search: "100% d", show: 1000 })
    expect(drivers.total).toBe(16)
    expect((await vacanciesPageData(db, TEST_ORG_ID, { view: "all", search: "hospital north" })).total).toBe(20)
    expect(await vacanciesPageData(db, OTHER_ORG, { view: "all" })).toMatchObject({ total: 0, any: false, vacancies: [] })
  })

  it("offers employers a few at a time and finds the others, never archived or another organisation's", async () => {
    const some = await employerChoices(db, TEST_ORG_ID)
    expect(some).toMatchObject({ more: true })
    expect(some.employers).toHaveLength(20)
    const names = async (q: object) => (await employerChoices(db, TEST_ORG_ID, q)).employers.map((e) => e.name)
    expect(await names({ search: "city" })).toEqual(["City Hospital", "City Hospital North"])
    expect(await names({ search: "clinic" })).toEqual([])
    expect(await names({ search: "%" })).toEqual([])
    expect((await names({ text: "City Hospital, North needs 2 nurses" }))[0]).toBe("City Hospital North")
  })
})

describe("income", () => {
  const range = { from: "2026-12-01", to: "2026-12-31" }
  const entry = (i: number, more: object = {}) => ({
    id: `i${String(i).padStart(3, "0")}`,
    externalId: `INC-${i}`,
    incomeDate: `2026-12-${String(1 + (i % 28)).padStart(2, "0")}`,
    type: i % 2 ? "candidate" : "employer",
    status: i % 3 ? "invoiced" : "paid",
    amount: i * 10,
    currency: "INR",
    invoiceDate: null,
    relatedLeadId: null,
    consultantId: null,
    ...more,
  })
  const engine = {
    leads: [{ id: "l1", externalId: "CAN-7", name: "Asha" }],
    income: [...Array.from({ length: 70 }, (_, i) => entry(i)), entry(900, { incomeDate: "2025-01-01" }), entry(901, { relatedLeadId: "l1" })],
    paymentsOf: () => [],
    refDate: () => "2026-12-25",
  } as unknown as MisEngine
  const run = (sp: Record<string, string>, recent: string[] = []) =>
    incomeRows(engine, { range, types: ["candidate", "employer"], query: incomeQuery(sp), recent, userName: new Map() })

  it("sends the first 30 of a period, then more, newest first", () => {
    const first = run({})
    expect(first.rows).toHaveLength(30)
    expect(first.total).toBe(71)
    expect(first.rows[0].incomeDate >= first.rows[29].incomeDate).toBe(true)
    expect(run({ show: "60" }).rows.slice(0, 30)).toEqual(first.rows)
    expect(run({ show: "abc" }).rows).toHaveLength(30)
  })

  it("filters, sorts and searches the whole period, not only the part on screen", () => {
    expect(run({ sort: "highest" }).rows[0].externalId).toBe("INC-901")
    expect(run({ sort: "lowest" }).rows[0].externalId).toBe("INC-0")
    expect(run({ status: "paid", show: "100" }).rows.every((r) => r.status === "paid")).toBe(true)
    expect(run({ q: "can-7" }).rows.map((r) => r.externalId)).toEqual(["INC-901"])
    expect(run({ q: "nothing like this" })).toMatchObject({ rows: [], total: 0, any: true })
    expect(incomeQuery({ status: "x", type: "x", sort: "x" })).toMatchObject({ status: "", type: "", sort: "" })
  })

  it("also sends the records changed last, so a save outside the list is confirmed", () => {
    const { rows, others } = run({}, ["i900", run({}).rows[0].id])
    expect(others.map((r) => r.id)).toEqual(["i900"])
    expect(rows.some((r) => r.id === "i900")).toBe(false)
  })

  it("offers only income somebody still owes, and finds the rest by search", async () => {
    const [asha, gone] = await leads(TEST_ORG_ID, "candidate", [{ name: "Asha Thomas" }, { name: "Gone", archivedAt: new Date() }])
    const base = { organisationId: TEST_ORG_ID, incomeType: "candidate", status: "invoiced", currency: "INR", incomeDate: "2026-12-05", amount: 100 }
    const rows = await db
      .insert(s.incomeEntries)
      .values([
        ...Array.from({ length: 22 }, (_, i) => ({ ...base, externalId: `OPEN-${i}` })),
        { ...base, externalId: "OLD-ASHA", incomeDate: "2026-01-01", relatedLeadId: asha },
        { ...base, externalId: "OLD-GONE", relatedLeadId: gone },
        { ...base, externalId: "OLD-PAID" },
        { ...base, externalId: "OLD-CANCELLED", status: "cancelled" },
      ] as never)
      .returning({ id: s.incomeEntries.id, externalId: s.incomeEntries.externalId })
    const id = (x: string) => rows.find((r) => r.externalId === x)!.id
    await db.insert(s.incomePayments).values([
      { organisationId: TEST_ORG_ID, incomeEntryId: id("OLD-PAID"), paymentDate: "2026-12-06", amount: 100, currency: "INR", dedupeKey: "a" },
      { organisationId: TEST_ORG_ID, incomeEntryId: id("OLD-ASHA"), paymentDate: "2026-12-06", amount: 40, currency: "INR", dedupeKey: "b" },
    ] as never)
    const open = (search?: string) =>
      openIncome(db, { organisationId: TEST_ORG_ID, isDemo: false, types: ["candidate"], search, basis: { range, asOf: "2026-12-25" } })
    const first = await open()
    expect(first.entries).toHaveLength(20)
    expect(first.more).toBe(true)
    expect((await open("old-")).entries).toMatchObject([{ externalId: "OLD-ASHA", amount: 100, paid: 40, collected: 40 }])
    expect((await open("asha")).entries).toHaveLength(1)
  })
})
