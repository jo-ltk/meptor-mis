import { describe, expect, it } from "vitest"
import { fiscalYearStart, weekRange } from "@/lib/dates"
import {
  outstandingAt,
  statusAfterFollowUp,
  validateAllocation,
  validateFollowUp,
  validateInvoiceTotal,
  type AllocationEvent,
} from "@/lib/business-development/rules"

describe("Business Development rules", () => {
  it("counts only No Response toward the three-attempt close", () => {
    expect(statusAfterFollowUp("No Response", 1)).toBe("Follow-up Required")
    expect(statusAfterFollowUp("No Response", 2)).toBe("Follow-up Required")
    expect(statusAfterFollowUp("No Response", 3)).toBe("Closed - No Response")
    expect(statusAfterFollowUp("Callback Requested", 0)).toBe("Follow-up Required")
    expect(statusAfterFollowUp("Connected", 0)).toBe("Follow-up Required")
    expect(statusAfterFollowUp("Interested", 0)).toBe("Interested")
    expect(statusAfterFollowUp("Not Interested", 0)).toBe("Not Interested")
  })

  it("requires a next action for callbacks and blocks ordinary follow-ups on closed enquiries", () => {
    expect(() => validateFollowUp("Callback Requested", "", "New")).toThrow(/next action/i)
    expect(() => validateFollowUp("Connected", null, "Closed - No Response")).toThrow(/reopen/i)
    expect(() => validateFollowUp("Connected", null, "Not Interested")).toThrow(/reopen/i)
    expect(() => validateFollowUp("Callback Requested", "Call next week", "Interested")).not.toThrow()
  })

  it("rejects over-allocation against either payment or invoice remainder", () => {
    expect(() => validateAllocation(5000, 4999, 10000)).toThrow(/money left in this payment/i)
    expect(() => validateAllocation(5000, 10000, 4999)).toThrow(/more than the invoice still needs/i)
    expect(() => validateAllocation(5000, 10000, 10000)).not.toThrow()
  })

  it("caps total invoices at the agreed work order amount", () => {
    expect(() => validateInvoiceTotal(3000000, 2000000, 5000000)).not.toThrow()
    expect(() => validateInvoiceTotal(3000001, 2000000, 5000000)).toThrow(/cannot exceed/i)
    expect(() => validateInvoiceTotal(5000000, 0, 5000000)).not.toThrow()
  })

  it("keeps later reversals out of historical outstanding balances", () => {
    const rows: AllocationEvent[] = [
      {
        id: "a1",
        amountMinor: 4000,
        paymentDate: "2026-03-31",
        allocatedAt: "2026-03-31T10:00:00+05:30",
        createdAt: "2026-03-31T10:00:00+05:30",
      },
      {
        id: "a2",
        amountMinor: 1000,
        paymentDate: "2026-04-02",
        allocatedAt: "2026-04-02T10:00:00+05:30",
        createdAt: "2026-04-02T10:00:00+05:30",
      },
      {
        id: "a3",
        amountMinor: 2000,
        paymentDate: "2026-03-31",
        allocatedAt: "2026-04-03T10:00:00+05:30",
        createdAt: "2026-04-03T10:00:00+05:30",
        reversalOf: "a1",
      },
    ]
    expect(outstandingAt(10000, "2026-03-01", "2026-03-31", rows)).toBe(6000)
    expect(outstandingAt(10000, "2026-03-01", "2026-04-02", rows)).toBe(5000)
    expect(outstandingAt(10000, "2026-03-01", "2026-04-03", rows)).toBe(7000)
  })

  it("uses April 1 financial years and Monday weeks", () => {
    expect(fiscalYearStart("2026-03-31", 4)).toBe("2025-04-01")
    expect(fiscalYearStart("2026-04-01", 4)).toBe("2026-04-01")
    expect(weekRange("2026-11-16", 1)).toEqual({ from: "2026-11-16", to: "2026-11-22" })
    expect(weekRange("2026-11-18", 1)).toEqual({ from: "2026-11-16", to: "2026-11-22" })
  })
})
