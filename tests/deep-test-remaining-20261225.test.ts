/** Deep test 2026-12-25, what was left: N4 one number of positions, R1 unpaid invoices under Follow-ups, N6 very large amounts, search matches shown. */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({
  user: { id: "rem-admin", name: "Asha", email: "rem@example.com", role: "admin", activeOrganisationId: "00000000-0000-4000-8000-000000000001" },
}))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/dashboard/follow-ups",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/components/data-freshness", () => ({ DataFreshness: () => null }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/modules/access", async (orig) => ({
  ...(await orig<typeof import("@/lib/modules/access")>()),
  isModuleEnabledFor: async () => true,
  isPartEnabledFor: async () => true,
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  type P = Parameters<typeof can>[1]
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  const need = async (permission?: P) => {
    if (permission && !can(auth.user.role, permission)) throw new PermissionError("No permission")
    return auth.user
  }
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => auth.user,
    getRequestUser: () => auth.user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePage: need,
    requireAreaPage: async (_part: string, permission?: P) => need(permission),
    requirePermission: need,
    requireModule: async () => {},
    requireLeadTypeModule: async () => {},
  }
})

import { saveAdSpend, saveAdsReport } from "@/app/(app)/dashboard/ad-spend-actions"
import FollowUpsPage from "@/app/(app)/dashboard/follow-ups/page"
import { getLeadDetail } from "@/app/(app)/dashboard/leads-actions"
import { saveVacancyAction, setVacancyStatusAction } from "@/app/(app)/dashboard/recruitment-actions"
import { moneyIn } from "@/components/form/confirm-large-money"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { spendProblem, submitSpend } from "@/lib/ads/spend-changes"
import { computeQuoteTotals, parseMinorAmount, parseNonNegativeMinorAmount } from "@/lib/business-development/rules"
import { addDays, today as todayFn } from "@/lib/dates"
import { incomeRecordSchema, paymentSchema, targetSchema } from "@/lib/entry-validation"
import { navBadges } from "@/lib/follow-up-badge"
import { MONEY_MAX, withMoneyCheck } from "@/lib/money-input"
import { employerList } from "@/lib/recruitment/employer-list"
import { employerQuery, hiringSummary, positionsDiffer, positionsNeeded } from "@/lib/recruitment/employer-view"
import { clientBlocks } from "@/lib/reporting/client"
import { loadEngine } from "@/lib/reporting/load"
import { foundIn } from "@/lib/search-match"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const ORG = auth.user.activeOrganisationId
const today = todayFn()
let client: PGlite
let db: Db
let source: typeof s.leadSources.$inferSelect
let employerStage = 0

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const role of ["admin", "employee"]) await ensureTestUserWithOrg(db, { id: `rem-${role}`, name: `rem-${role}`, email: `rem-${role}@example.com`, role }, ORG)
  ;[source] = await db.select().from(s.leadSources).limit(1)
  employerStage = (await db.select().from(s.stageDefinitions)).find((x) => x.leadType === "employer" && x.organisationId === ORG)!.id
}, 180_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client?.close()
})

describe("N4 how many people an employer needs", () => {
  const LIST = employerQuery(() => undefined)
  async function employer(name: string, positionsRequired: number | null) {
    const [row] = await db
      .insert(s.leads)
      .values({ organisationId: ORG, leadType: "employer", name, enquiryDate: today, sourceRaw: source.name, sourceId: source.id, platform: source.platform, stageId: employerStage, positionsRequired })
      .returning()
    return row.id
  }
  const vacancy = async (employerLeadId: string, title: string, positions: number) => {
    const r = await saveVacancyAction({ employerLeadId, title, positions, status: "open", openedDate: today })
    if (!r.ok) throw new Error(r.error)
    return r.data.id
  }
  /** The number on each screen: the record's Overview, the list's row, and the reports. */
  async function everywhere(id: string) {
    const detail = await getLeadDetail(id)
    if (!detail.ok) throw new Error(detail.error)
    const list = await employerList(db, { ...LIST, organisationId: ORG, isDemo: false, today, overdueIncludesOnHold: false })
    const row = list.rows.find((r) => r.id === id)!
    const engine = await loadEngine(db, { today, cacheScope: "n4" })
    const range = { from: addDays(today, -1), to: today }
    return {
      overview: positionsNeeded(detail.data!.lead),
      list: positionsNeeded(row),
      hiring: hiringSummary(row),
      report: clientBlocks(engine, range, range).employers.employers.find((x) => x.id === id)?.positions,
    }
  }

  it("is the sum of their vacancies everywhere, whatever was typed on the record", async () => {
    const id = await employer("Two Vacancies Ltd", 2)
    expect(await everywhere(id)).toEqual({ overview: 2, list: 2, hiring: "2 positions needed", report: 2 })
    const nurse = await vacancy(id, "Nurse", 2)
    expect(await everywhere(id)).toEqual({ overview: 2, list: 2, hiring: "Nurse · 2 positions", report: 2 })
    // The cached report has to notice the second vacancy by itself: no lead was changed.
    await vacancy(id, "Cook", 2)
    expect(await everywhere(id)).toMatchObject({ overview: 4, list: 4, report: 4, hiring: expect.stringContaining("4 positions") })
    // Closed ones stay in the total, but nobody is needed for them now.
    expect(await setVacancyStatusAction({ id: nurse, status: "closed" })).toMatchObject({ ok: true })
    expect(await everywhere(id)).toEqual({ overview: 4, list: 4, hiring: "Cook · 2 positions", report: 4 })
  })

  it("warns where another number is typed on the record", () => {
    expect(positionsDiffer("2", 4)).toMatch(/add up to 4 positions/)
    for (const [typed, sum] of [["4", 4], ["", 4], ["2", null]] as const) expect(positionsDiffer(typed, sum)).toBeNull()
  })
})

describe("R1 unpaid Business Development invoices under Follow-ups", () => {
  async function page(params: Record<string, string> = {}) {
    const content = (FollowUpsPage({ searchParams: Promise.resolve(params) }) as React.ReactElement<{ children: React.ReactElement }>).props.children
    const html = renderToStaticMarkup(await (content.type as (p: unknown) => Promise<React.ReactElement>)(content.props))
    return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
  }
  const as = (role: string) => (auth.user = { ...auth.user, id: `rem-${role}`, role })
  const badge = async () => (await navBadges(auth.user as never))["/dashboard/follow-ups"]
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    const own = { organisationId: ORG, createdBy: "rem-admin" }
    const [c] = await db.insert(s.bdCompanies).values({ ...own, name: "Owes Money Ltd", phone: "9847011111" }).returning()
    const [e] = await db.insert(s.bdEnquiries).values({ ...own, companyId: c.id, enquiryDate: today, description: "Payroll", status: "Work Confirmed" }).returning()
    const [q] = await db
      .insert(s.bdQuotations)
      .values({ ...own, quoteNumber: "Q-R1", companyId: c.id, enquiryId: e.id, quoteDate: today, amountMinor: 900_000, subtotalMinor: 900_000, currency: "INR", status: "Accepted" })
      .returning()
    const [w] = await db
      .insert(s.bdWorkOrders)
      .values({ ...own, orderNumber: "W-R1", companyId: c.id, enquiryId: e.id, quotationId: q.id, agreedAmountMinor: 900_000, currency: "INR", status: "Completed" })
      .returning()
    ids.company = c.id
    const invoice = async (invoiceNumber: string, dueDate: string | null, more = {}) => {
      const [i] = await db
        .insert(s.bdInvoices)
        .values({ ...own, invoiceNumber, companyId: c.id, workOrderId: w.id, invoiceDate: addDays(today, -10), dueDate, amountMinor: 100_000, currency: "INR", ...more })
        .returning()
      ids[invoiceNumber] = i.id
    }
    await invoice("I-LATER", addDays(today, 30))
    await invoice("I-NODATE", null)
    await invoice("I-LATE", addDays(today, -5))
    await invoice("I-ARCHIVED", addDays(today, -5), { archivedAt: new Date() })
  })

  it("lists every unpaid invoice, the longest waiting first, and the badge counts the ones due now", async () => {
    as("admin")
    const all = await page()
    expect(all).toContain("Money to collect (3)")
    expect(all.indexOf("I-LATE")).toBeLessThan(all.indexOf("I-NODATE"))
    expect(all.indexOf("I-NODATE")).toBeLessThan(all.indexOf("I-LATER"))
    expect(all).not.toContain("I-ARCHIVED")
    expect(all).not.toContain("all caught up")
    expect(await page({ show: "money" })).toContain("I-LATE")
    expect(await page({ show: "overdue" })).not.toContain("I-LATE")
    // Two to collect now; nobody to call, which is what the menu's "people to call" says.
    expect(await badge()).toMatchObject({ count: 2, calls: 0 })
  })

  it("a payment takes the invoice off the page and the badge", async () => {
    as("admin")
    const [p] = await db
      .insert(s.bdPayments)
      .values({ organisationId: ORG, companyId: ids.company, paymentDate: today, amountMinor: 100_000, currency: "INR", method: "Cash", idempotencyKey: "r1" })
      .returning()
    await db.insert(s.bdPaymentAllocations).values({ organisationId: ORG, paymentId: p.id, invoiceId: ids["I-LATE"], amountMinor: 100_000 })
    expect(await page()).toContain("Money to collect (2)")
    expect(await badge()).toMatchObject({ count: 1 })
  })

  it("someone without access to money sees none of it", async () => {
    as("employee")
    expect(await page()).not.toContain("Money to collect")
    expect(await badge()).toMatchObject({ count: 0 })
    as("admin")
  })

  it("every Business Development change redraws the shared figures, Follow-ups among them", () => {
    const src = readFileSync("src/app/(app)/dashboard/business-development/actions.ts", "utf8")
    const actions = src.split(/^export async function /m).slice(1)
    const without = actions
      .filter((body) => !/revalidateFigures\(|revalidateArchive\(|revalidateBdLists\(/.test(body))
      .map((body) => body.slice(0, body.indexOf("(")))
    // quotationStatusAction and archiveStatusAction only read; no figure is counted from a setting.
    expect(without.filter((name) => !/StatusAction$|^addSetting/.test(name) || /^update/.test(name))).toEqual([])
  })
})

describe("search results say why they are there", () => {
  it("names the field that matched when the row does not show it", () => {
    expect(foundIn("deep", [["Email", "deep@example.com"]])).toBe("Email: deep@example.com")
    for (const [q, value] of [["", "a"], ["deep", null], ["deep", "other"]] as const) expect(foundIn(q, [["Email", value]])).toBeNull()
  })
})

describe("N6 an amount with too many digits", () => {
  const BIG = "999999999999"
  it("is refused by the server wherever money is saved", async () => {
    expect(await saveAdSpend({ platform: "google", periodStart: "2026-12-01", amount: Number(BIG), notes: "" })).toMatchObject({ ok: false })
    expect(await saveAdsReport({ platform: "meta", months: [{ periodStart: "2026-12-01", amount: 100_000_001 }] })).toMatchObject({ ok: false })
    expect(await db.select().from(s.adSpend)).toHaveLength(0)
    expect(await saveAdSpend({ platform: "google", periodStart: "2026-12-01", amount: 100_000_000, notes: "" })).toMatchObject({ ok: true })
    for (const schema of [incomeRecordSchema.shape.amount, targetSchema.shape.targetAmount, paymentSchema.shape.amount]) {
      expect(schema.safeParse(BIG).success).toBe(false)
      expect(schema.safeParse(String(MONEY_MAX)).success).toBe(true)
    }
    expect(() => parseMinorAmount(BIG)).toThrow(/too large/)
    expect(() => parseNonNegativeMinorAmount(BIG)).toThrow(/too large/)
    const line = { description: "x", quantityMilli: 2_000_000, unitPriceMinor: MONEY_MAX * 100, discountMinor: 0, taxRateBp: 0 }
    expect(() => computeQuoteTotals([line])).toThrow(/too large/)
  })

  it("is said while typing, in every money box", () => {
    expect(withMoneyCheck()(BIG, {})).toMatch(/too large/)
    expect(withMoneyCheck()("1,00,000", {})).toBeNull()
    expect(spendProblem(BIG)).toMatch(/too large.*10 crore/)
  })

  it("a large but possible ad spend is asked about first", async () => {
    const save = vi.fn(async () => ({ ok: true as const }))
    const ui = { save, invalid: vi.fn(), failed: vi.fn(), saved: vi.fn(), close: vi.fn() }
    const form = { month: "2026-12", amount: "50,00,000", notes: "" }
    expect(await submitSpend(form, { ...ui, confirm: async () => false })).toBe(false)
    expect(save).not.toHaveBeenCalled()
    expect(await submitSpend(form, { ...ui, confirm: async () => true })).toBe(true)
    // Every form asks through form-kit: only amounts that were typed or changed count.
    const box = (value: string, money: string) => ({ value, dataset: { money } })
    const inputs = { querySelectorAll: () => [box("20000000", "20000000.00"), box("30000000", "")] }
    expect(moneyIn(inputs as unknown as HTMLFormElement)).toEqual([30_000_000])
  })
})
