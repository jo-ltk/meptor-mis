import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { hasPlaceholderLeak } from "@/lib/assistant/placeholder"
import { parsePlan } from "@/lib/assistant/planner"
import { invoiceDisplayStatus } from "@/lib/business-development/rules"

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

describe("assistant placeholder leak guard", () => {
  it("flags unfilled template placeholders", () => {
    for (const text of [
      "{{company}} owes ₹5,000",
      "The amount is [insert amount].",
      "Invoice <invoice number> is due",
      "Balance: ₹X",
      "Status: TBD",
      "Hello {name}, your total is ${amount}",
    ])
      expect(hasPlaceholderLeak(text), text).toBe(true)
  })

  it("does not flag ordinary answers", () => {
    for (const text of [
      "INV-BD-1 for Acme BD Ltd is Partially paid; outstanding ₹6,000.",
      "See reference [1] and the note x < 5.",
      "Quotation numbers look like QT-2026-XXXXXXXX.",
      "Collected ₹1,23,456 this month (45.2% of target).",
    ])
      expect(hasPlaceholderLeak(text), text).toBe(false)
  })

  it("drops a placeholder search from a model plan but keeps the routing", () => {
    expect(parsePlan('{"intent":"bd","bdKind":"invoice","search":"{{company}}"}')).toEqual({ intent: "bd", bdKind: "invoice" })
    expect(parsePlan('{"intent":"bd","bdKind":"invoice","bdFilter":"unpaid","search":"Acme"}')).toMatchObject({
      intent: "bd",
      bdKind: "invoice",
      bdFilter: "unpaid",
      search: "Acme",
    })
  })

  it("route buffers model text and falls back instead of streaming a placeholder", () => {
    const route = read("src/app/api/assistant/route.ts")
    expect(route).toContain("hasPlaceholderLeak(text)")
    expect(route).not.toContain('send({ t: "delta", text })\n              wrote = true')
  })
})

describe("paid invoice status", () => {
  it("computes Paid / Partially paid / Overdue / Outstanding from allocations", () => {
    expect(invoiceDisplayStatus(500_000, 500_000, "2026-11-21", "2026-12-01")).toBe("Paid")
    expect(invoiceDisplayStatus(500_000, 600_000, null, "2026-12-01")).toBe("Paid") // overpaid
    expect(invoiceDisplayStatus(500_000, 200_000, "2026-11-21", "2026-12-01")).toBe("Partially paid")
    expect(invoiceDisplayStatus(500_000, 0, "2026-11-21", "2026-12-01")).toBe("Overdue")
    expect(invoiceDisplayStatus(500_000, 0, "2026-12-21", "2026-12-01")).toBe("Outstanding")
    expect(invoiceDisplayStatus(500_000, 0, null, "2026-12-01")).toBe("Outstanding")
  })

  it("register, detail, list SQL and assistant all use the computed status, never stored Issued", () => {
    const invoices = read("src/lib/business-development/invoices.ts")
    expect(invoices.match(/invoiceDisplayStatus\(/g)?.length).toBe(2) // register + detail
    expect(invoices).toContain("then 'Paid'") // invoicePage SQL
    const retrieve = read("src/lib/assistant/retrieve.ts")
    expect(retrieve).toContain("THEN 'Paid'")
    expect(retrieve).toContain("displayStatus")
  })
})

describe("income KPI stale after save/delete", () => {
  it("refreshes until server data confirms the saved/deleted row (KPI rides the same payload)", () => {
    const client = read("src/app/(app)/dashboard/income/income-client.tsx")
    expect(client).toContain("useRefreshUntilConfirmed")
    expect(client).toContain("useRefreshUntilConfirmed(router, unconfirmed, SAVED_ROW_MS)")
    expect(client).toContain("useRefreshUntilConfirmed(router, unconfirmedTarget, SAVED_ROW_MS)")
    // Bounded: stops after SAVED_ROW_MS, never an endless refresh loop.
    expect(read("src/lib/use-refresh-until-confirmed.ts")).toContain("Date.now() - startedAt.current > maxMs")
  })

  it("record-payment refreshes until the record shows the payment", () => {
    expect(read("src/app/(app)/dashboard/income/income-extras-client.tsx")).toContain("useRefreshUntilConfirmed(router, !!paidEntry")
  })
})

describe("organisation members count unify (1 vs 5)", () => {
  it("members tab lists through the same definer function as Team/count, preview excluded", () => {
    const data = read("src/lib/organisation-page-data.ts")
    expect(data).toContain("app_list_organisation_members(${organisationId}::uuid, ${PREVIEW_EMAIL_LIKE})")
    expect(data).toContain("memberCount: seats.active + seats.deactivated")
  })

  it("licence, Team chips and org overview all read the one countSeats source", () => {
    expect(read("src/app/(app)/dashboard/admin/settings/licence/page.tsx")).toContain("countSeats(tx, active.organisationId)")
    expect(read("src/app/(app)/dashboard/admin/users/page.tsx")).toContain("countSeats(tx, active.organisationId)")
    expect(read("src/lib/licence/enforcement.ts")).toContain("app_list_organisation_members")
  })
})
