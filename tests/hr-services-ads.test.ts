/** The HR Services list, its one-press next step, one ad platform's list, and the spend read from a report. */
import { PGlite } from "@electric-sql/pglite"
import { and, eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

type TestUser = { id: string; name: string; email: string; role: string; activeOrganisationId: string | null }
const { authState } = vi.hoisted(() => ({ authState: { currentUser: null as null | TestUser } }))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!authState.currentUser) throw new SessionEndedError("Your session has ended.")
      if (!can(authState.currentUser.role, permission)) throw new PermissionError("You do not have permission to do this.")
      return authState.currentUser
    },
    requireLeadTypeModule: async () => {},
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations, seedOrganisationDefaults } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { readAdsReportFile, saveAdSpend, saveAdsReport } from "@/app/(app)/dashboard/ad-spend-actions"
import { changeLeadFollowUp, changeLeadStage } from "@/app/(app)/dashboard/leads/lead-changes-actions"
import { addDays, today as todayFn } from "@/lib/dates"
import { hrServiceList, hrServiceSuggestions } from "@/lib/recruitment/hr-service-list"
import { nextStep } from "@/lib/recruitment/hr-service-view"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b7"
const admin: TestUser = { id: "hr-admin", name: "Admin", email: "hr-admin@test.local", role: "admin", activeOrganisationId: TEST_ORG_ID }
const viewer: TestUser = { ...admin, id: "hr-viewer", email: "hr-viewer@test.local", role: "viewer" }
const outsider: TestUser = { ...admin, id: "hr-out", email: "hr-out@test.local", activeOrganisationId: ORG_B }
const today = todayFn()

let client: PGlite
let db: Db
let stages: (typeof s.stageDefinitions.$inferSelect)[] = []
const stage = (key: string) => stages.find((x) => x.key === key)!
async function add(name: string, extra: Partial<typeof s.leads.$inferInsert> = {}, hr: Partial<typeof s.hrServiceLeads.$inferInsert> = {}) {
  const [row] = await db
    .insert(s.leads)
    .values({
      organisationId: TEST_ORG_ID,
      leadType: "hr_service",
      name,
      enquiryDate: today,
      platform: "other",
      stageId: stage("new_enquiry").id,
      ...extra,
    } as typeof s.leads.$inferInsert)
    .returning()
  await db.insert(s.hrServiceLeads).values({ organisationId: row.organisationId, leadId: row.id, ...hr })
  return row
}
const list = (extra: Partial<Parameters<typeof hrServiceList>[1]> = {}) =>
  hrServiceList(db, { organisationId: TEST_ORG_ID, isDemo: false, today, overdueIncludesOnHold: false, ...extra })
const names = async (extra: Parameters<typeof list>[0] = {}) => (await list(extra)).rows.map((r) => r.name).sort()
const read = async (id: string) => ({
  lead: (await db.select().from(s.leads).where(eq(s.leads.id, id)))[0],
  hr: (await db.select().from(s.hrServiceLeads).where(eq(s.hrServiceLeads.leadId, id)))[0],
})
const failure = async (p: Promise<{ ok: boolean; error?: string }>) => {
  const r = await p
  expect(r.ok).toBe(false)
  return r.error ?? ""
}
const move = (lead: { id: string; updatedAt: Date }, key: string, extra: object = {}) =>
  changeLeadStage({
    type: "hr_service",
    id: lead.id,
    version: lead.updatedAt.toISOString(),
    stageId: stage(key).id,
    date: today,
    reason: "",
    ...extra,
  })

beforeAll(async () => {
  client = new PGlite()
  db = drizzle(client, { schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureTestOrganisation(db)
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Org B", slug: "org-b-hr" })
  await ensureDefaults(db)
  await seedOrganisationDefaults(db, TEST_ORG_ID)
  await seedOrganisationDefaults(db, ORG_B)
  await ensureTestUserWithOrg(db, admin)
  await ensureTestUserWithOrg(db, viewer)
  await ensureTestUserWithOrg(db, outsider, ORG_B)
  stages = await db
    .select()
    .from(s.stageDefinitions)
    .where(and(eq(s.stageDefinitions.leadType, "hr_service"), eq(s.stageDefinitions.organisationId, TEST_ORG_ID)))
}, 180_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client?.close()
})
beforeEach(async () => {
  authState.currentUser = admin
  await db.delete(s.leads)
  await db.delete(s.adSpend)
})

describe("HR Services list", () => {
  it("shows the service, finds a company by it, and counts each view", async () => {
    await add("Acme", { contactPerson: "Asha" }, { serviceType: "Payroll Management" })
    await add("Won Co", { stageId: stage("converted").id }, { serviceType: "HR Compliance" })
    await add("Lost Co", { stageId: stage("not_converted").id })
    const all = await list()
    expect(all.counts).toEqual({ all: 3, due: 0, active: 1, converted: 1, closed: 1 })
    expect(all.rows.find((r) => r.name === "Acme")).toMatchObject({ serviceType: "Payroll Management", contactPerson: "Asha" })
    expect(await names({ search: "payroll" })).toEqual(["Acme"])
    expect(await names({ search: "asha" })).toEqual(["Acme"])
    expect(await names({ view: "closed" })).toEqual(["Lost Co"])
  })

  it("a follow-up that an import kept with the service counts as due", async () => {
    await add("Imported", {}, { followUpDate: addDays(today, -1) })
    expect(await names({ view: "due" })).toEqual(["Imported"])
    expect((await list()).rows[0].nextFollowUp).toBe(addDays(today, -1))
  })

  it("an Ads page holds its own platform only: rows, counts and people", async () => {
    await add("From Meta", { platform: "meta", assignedTo: "Meera" })
    await add("From Google", { platform: "google", assignedTo: "Gopal" })
    const meta = await list({ platform: "meta" })
    expect(meta.rows.map((r) => r.name)).toEqual(["From Meta"])
    expect(meta.counts.all).toBe(1)
    expect(meta.owners).toEqual(["Meera"])
  })

  it("never shows another organisation's enquiry", async () => {
    const [other] = await db
      .select()
      .from(s.stageDefinitions)
      .where(and(eq(s.stageDefinitions.organisationId, ORG_B), eq(s.stageDefinitions.leadType, "hr_service")))
      .limit(1)
    await add("Theirs", { organisationId: ORG_B, stageId: (other ?? stage("new_enquiry")).id })
    expect(await names()).toEqual([])
  })

  it("offers the services from Settings, then other wordings in use, each once", async () => {
    await add("A", {}, { serviceType: "payroll management" })
    await add("B", {}, { serviceType: "Shift planning" })
    const { services } = await hrServiceSuggestions(db, { organisationId: TEST_ORG_ID, isDemo: false })
    expect(services.filter((x) => /payroll/i.test(x))).toEqual(["Payroll Management"])
    expect(services.at(-1)).toBe("Shift planning")
  })
})

describe("the next step", () => {
  const listed = () => stages.map((x) => ({ ...x, count: 0 }))
  it("leads from the first contact to the end, one stage at a time", () => {
    const labels: string[] = []
    let at = stage("new_enquiry")
    for (
      let next = nextStep({ stageId: at.id, stageCategory: at.category }, listed());
      next;
      next = nextStep({ stageId: at.id, stageCategory: at.category }, listed())
    ) {
      labels.push(next.label)
      at = stages.find((x) => x.id === next.stage.id)!
    }
    expect(labels).toEqual([
      "Contact them",
      "Hold the consultation",
      "Discuss the fees",
      "Send the proposal",
      "Get the agreement signed",
      "Follow up once more",
      "Mark as converted",
    ])
    expect(nextStep({ stageId: stage("on_hold").id, stageCategory: "on_hold" }, listed())).toBeNull()
  })

  it("one save moves the stage and fills in the date, the status, the note and the follow-up", async () => {
    const lead = await add("Acme")
    const r = await move(lead, "proposal_sent", { note: "Sent by mail", nextDate: addDays(today, 3) })
    if (!r.ok) throw new Error(r.error)
    const now = await read(lead.id)
    expect(now.lead).toMatchObject({ stageId: stage("proposal_sent").id, nextFollowUpDate: addDays(today, 3) })
    expect(now.lead.notes).toContain("Sent by mail")
    expect(now.hr).toMatchObject({
      proposalDate: today,
      proposalAgreementStatus: "Proposal sent",
      followUpDate: addDays(today, 3),
      followUpStatus: "Pending",
    })
    expect(await failure(move(lead, "agreement_signed"))).toMatch(/someone else changed/i)
  })

  it("the end closes the follow-up and records whether they became a client", async () => {
    const won = await add("Yes", { nextFollowUpDate: today })
    expect((await move(won, "converted", { confirmed: true })).ok).toBe(true)
    expect(await read(won.id)).toMatchObject({
      lead: { nextFollowUpDate: null },
      hr: { conversionStatus: "Converted", followUpStatus: "Completed", followUpDate: null },
    })
    const lost = await add("No")
    expect((await move(lost, "not_converted", { reason: "Too expensive", confirmed: true })).ok).toBe(true)
    expect(await read(lost.id)).toMatchObject({ lead: { nonConversionReason: "Too expensive" }, hr: { conversionStatus: "Not Converted" } })
  })

  it("is refused for a viewer and for another organisation", async () => {
    const lead = await add("Protected")
    for (const user of [viewer, outsider]) {
      authState.currentUser = user
      await failure(move(lead, "contacted"))
      await failure(
        changeLeadFollowUp({
          type: "hr_service",
          id: lead.id,
          version: lead.updatedAt.toISOString(),
          done: false,
          note: "x",
          nextDate: "",
        }),
      )
    }
    expect((await read(lead.id)).lead.updatedAt).toEqual(lead.updatedAt)
  })
})

describe("spend from an ads report", () => {
  const upload = (text: string, name = "report.csv", platform = "meta") => {
    const form = new FormData()
    form.set("platform", platform)
    form.set("file", new File([text], name))
    return readAdsReportFile(form)
  }
  const spend = () => db.select().from(s.adSpend)

  it("reads the file without saving, then saves every month and keeps the notes", async () => {
    expect((await saveAdSpend({ platform: "meta", periodStart: "2026-11-01", amount: 10, notes: "with GST" })).ok).toBe(true)
    const r = await upload("Campaign name,Month,Amount spent (INR)\nA,2026-11-01 - 2026-11-30,1200.50\nA,2026-10-01 - 2026-10-31,900\n")
    expect(r).toEqual({
      ok: true,
      data: [
        { month: "2026-11", amount: 1200.5 },
        { month: "2026-10", amount: 900 },
      ],
    })
    expect(await spend()).toHaveLength(1)
    if (!r.ok) return
    expect(
      (await saveAdsReport({ platform: "meta", months: r.data.map((m) => ({ periodStart: `${m.month}-01`, amount: m.amount })) })).ok,
    ).toBe(true)
    const saved = (await spend()).map((x) => [x.periodStart, Number(x.amount), x.notes]).sort()
    expect(saved).toEqual([
      ["2026-10-01", 900, null],
      ["2026-11-01", 1200.5, "with GST"],
    ])
  })

  it("saves all months or none", async () => {
    await failure(
      saveAdsReport({
        platform: "meta",
        months: [
          { periodStart: "2026-10-01", amount: 5 },
          { periodStart: "2026-11-01", amount: -1 },
        ],
      }),
    )
    expect(await spend()).toHaveLength(0)
  })

  it("is for people who may enter spend, and says what is wrong with a file", async () => {
    expect(await failure(upload("hello,world\n1,2\n"))).toMatch(/No spend column/)
    expect(await failure(upload("x", "photo.png"))).toMatch(/Excel|CSV/)
    authState.currentUser = viewer
    await failure(upload("Month,Amount spent (INR)\n2026-11-01,5\n"))
    await failure(saveAdsReport({ platform: "meta", months: [{ periodStart: "2026-11-01", amount: 5 }] }))
    expect(await spend()).toHaveLength(0)
  })
})
