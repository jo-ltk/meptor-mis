/**
 * Deep test of 2026-12-25, money and screen bugs: one outstanding total on every page (recruitment + HR services + Business Development),
 * the Sent step in a quotation's history, goals above 0, a warning above the amount left to invoice, the solid top bar and one theme source.
 * Real services on in-memory PostgreSQL.
 */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { who } = vi.hoisted(() => ({ who: { userId: "deep-money", role: "admin" } }))
const ORG = "00000000-0000-4000-8000-000000000001"
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/lib/modules/access", async (orig) => ({ ...(await orig<typeof import("@/lib/modules/access")>()), isModuleEnabledFor: async () => true }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  const user = {
    get id() { return who.userId },
    name: "Asha", email: "deep-money@example.com",
    get role() { return who.role },
    activeOrganisationId: "00000000-0000-4000-8000-000000000001",
  }
  return {
    PermissionError, SessionEndedError,
    getCurrentUser: async () => user,
    getRequestUser: () => user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (p: Parameters<typeof can>[1]) => {
      if (!can(user.role as never, p)) throw new PermissionError("no")
      return user
    },
  }
})

import { decideQuotationFormAction } from "@/app/(app)/dashboard/business-development/actions"
import { UnpaidLine } from "@/components/dashboard/pulse"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { invoiceAmountProblem } from "@/lib/business-development/rules"
import {
  bdOutstanding, bdReport, createCompany, createEnquiry, createInvoice, createQuotation, dashboardData, decideQuotation, invoiceDetail,
  quotationDetail, recordPayment, updateWorkStatus,
} from "@/lib/business-development/service"
import { addDays, monthRange, today, weekRange } from "@/lib/dates"
import { targetSchema } from "@/lib/entry-validation"
import { loadEngine } from "@/lib/reporting/load"
import { monthly, monthlyOwedDates, UNPAID_BASIS, unpaidByCurrency, weekly } from "@/lib/reporting/reports"
import { themeToApply } from "@/lib/theme-default"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const T = today()
const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n")

async function draft(name: string, amount: string) {
  const { company } = await createCompany({ name })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: T, description: "Audit" })
  const quote = await createQuotation({ enquiryId: enquiry.id, quoteDate: T, currency: "INR", items: [{ description: "Service", quantity: "1", unitPrice: amount }] })
  return { company, quote }
}
let invoiceId: string

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: who.userId, name: "Asha", email: "deep-money@example.com", role: "admin" }, ORG)
  // Recruitment: ₹10 billed, ₹1 paid, so ₹9 open.
  const [row] = await db.insert(s.incomeEntries).values({ organisationId: ORG, externalId: "I-1", incomeDate: T, incomeType: "candidate", status: "partly_paid", amount: 10, currency: "INR" }).returning()
  await db.insert(s.incomePayments).values({ organisationId: ORG, incomeEntryId: row.id, paymentDate: T, amount: 1, currency: "INR", dedupeKey: "a" })
  // Business Development: ₹150 agreed, ₹120 billed, ₹19.50 paid, so ₹100.50 open.
  const { company, quote } = await draft("Acme", "150")
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  const invoice = await createInvoice({ workOrderId: order!.id, invoiceNumber: "A/1", invoiceDate: T, dueDate: addDays(T, 10), amount: "120" })
  invoiceId = invoice.id
  await recordPayment({
    companyId: company.id, paymentDate: T, amount: "19.50", currency: "INR", idempotencyKey: "p1", reference: "p1", allocations: [{ invoiceId, amount: "19.50" }],
  })
}, 60_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("N7: one outstanding total", () => {
  it("Business Development, Week, Month and the dashboard line agree, and the parts are named", async () => {
    const m = await loadEngine(db, { today: T })
    const home = (await dashboardData()).financial.find((x) => x.currency === "INR")!.outstandingMinor
    expect(home).toBe(10_050)
    const [now] = await bdOutstanding([null])
    expect(now).toEqual([{ currency: "INR", minor: home }])

    const week = weekRange(T)
    const finance = (await bdReport(week.from, week.to)).finance
    expect(finance.find((x) => x.currency === "INR")!.outstandingMinor).toBe(home)
    const income = weekly(m, week, [], finance.map((x) => ({ currency: x.currency, minor: x.outstandingMinor }))).sections.find((x) => x.id === "income")!.rows
    const inWeek = (part: keyof typeof UNPAID_BASIS) => income.find((r) => r.label === `${UNPAID_BASIS[part]}, right now (INR)`)?.total
    expect([inWeek("own"), inWeek("bd"), inWeek("all")]).toEqual([9, 100.5, 109.5])
    expect(income.some((r) => r.label.startsWith("Outstanding invoices"))).toBe(false)

    const month = monthRange(T).from
    const rows = monthly(m, month, null, await bdOutstanding(monthlyOwedDates(month))).rows
    // Nothing was billed last month: the balance then is 0, not today's.
    expect(rows.find((r) => r.label === `${UNPAID_BASIS.all} (INR)`)).toMatchObject({ current: 109.5, previous: 0, qtd: null, ytd: null })

    const line = renderToStaticMarkup(
      (await UnpaidLine({ unpaid: Promise.resolve({ rows: unpaidByCurrency(m, T, now), withBd: true, missing: false }) }))!,
    ).replace(/<[^>]+>/g, "")
    for (const part of ["right now", "₹109.5", "recruitment and HR services ₹9", "Business Development ₹100.5"]) expect(line).toContain(part)
  })

  it("without Business Development the figure stays recruitment and HR services only", async () => {
    const m = await loadEngine(db, { today: T })
    expect(unpaidByCurrency(m, T)).toEqual([{ currency: "INR", own: 9, bd: 0, all: 9 }])
    const labels = weekly(m, weekRange(T), null).sections.find((x) => x.id === "income")!.rows.map((r) => r.label)
    expect(labels.some((l) => l.includes("Business Development"))).toBe(false)
  })

  it("a role without Business Development gets no Business Development money", async () => {
    who.role = "recruiter"
    try {
      await expect(bdOutstanding([null])).rejects.toThrow()
    } finally {
      who.role = "admin"
    }
  })
})

describe("quotation history", () => {
  it("accepting a draft records Sent, then Accepted, at different times", async () => {
    const { quote } = await draft("Beta", "50")
    const form = new FormData()
    for (const [k, v] of Object.entries({ quotationId: quote.id, status: "Accepted", draft: "yes" })) form.set(k, v)
    expect((await decideQuotationFormAction(form))?.error).toBeUndefined()
    const stored = await db.select().from(s.bdQuotationHistory).where(eq(s.bdQuotationHistory.quotationId, quote.id))
    const at = (status: string) => stored.find((h) => h.toStatus === status)!.changedAt.getTime()
    expect(at("Sent")).toBeGreaterThan(at("Draft"))
    // An older save gave both steps one time: they still read in order.
    await db.update(s.bdQuotationHistory).set({ changedAt: new Date() }).where(eq(s.bdQuotationHistory.quotationId, quote.id))
    expect((await quotationDetail(quote.id))!.history.map((x) => x.h.toStatus)).toEqual(["Draft", "Sent", "Accepted"])
  })
})

describe("amounts", () => {
  it("a goal must be above 0; clearing one is deleting it", () => {
    const goal = { periodType: "month", periodStart: "2026-12-01", incomeType: "candidate", currency: "INR" }
    expect(targetSchema.safeParse({ ...goal, targetAmount: 0 }).error?.issues[0].message).toContain("above 0")
    expect(targetSchema.safeParse({ ...goal, targetAmount: 1 }).success).toBe(true)
    expect(read("src/app/(app)/dashboard/income/income-client.tsx")).not.toContain("(0 or more)")
  })

  it("invoicing more than what is left is said in the form, on create and edit", async () => {
    expect(invoiceAmountProblem(150, 15_000, "INR")).toBeNull()
    expect(invoiceAmountProblem(150.01, 15_000, "INR")).toContain("more than what is left to invoice")
    expect(invoiceAmountProblem(1, 0, "INR")).toContain("Nothing is left")
    // Editing: the invoice's own amount is free again.
    expect((await invoiceDetail(invoiceId))!.editableUpToMinor).toBe(15_000)
    for (const f of ["src/components/business-development/step-popups.tsx", "src/app/(app)/dashboard/invoices/[id]/invoice-edit-form.tsx"])
      expect(read(f)).toContain("validate={(v) => invoiceAmountProblem(")
  })
})

describe("screen", () => {
  it("the top bar is solid and messages follow its real position", () => {
    expect(read("src/components/app-navbar.tsx")).not.toMatch(/bg-card\/\d/)
    expect(read("src/app/(app)/dashboard/layout.tsx")).not.toMatch(/bg-card\/\d/)
    expect(read("src/components/ui/sonner.tsx")).toContain('marginTop: "var(--toast-shift, 0px)"')
  })

  it("the default theme is taken over unless the person chose one", () => {
    const base = { stored: null, applied: null, seen: null, theme: "light" }
    expect(themeToApply(base)).toBeNull()
    expect(themeToApply({ ...base, theme: "dark" })).toBe("dark")
    // Dark came from another organisation's default, not from the person: this one is light.
    expect(themeToApply({ ...base, stored: "dark", applied: "dark" })).toBe("light")
    expect(themeToApply({ ...base, stored: "dark" })).toBeNull()
    // The administrator changed the default.
    expect(themeToApply({ ...base, stored: "dark", seen: "dark", theme: "light" })).toBe("light")
  })

  it("the theme switch is in the phone menu too", () => {
    expect(read("src/components/app-sidebar.tsx")).toMatch(/<ThemeToggle[\s\S]{0,260}sm:hidden/)
  })
})
