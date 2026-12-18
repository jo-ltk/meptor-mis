import { describe, expect, it } from "vitest"
import { outstandingAsOf } from "@/lib/business-development/rules"

type Inv = { id: string; amountMinor: number }
type Alloc = {
  allocation: { invoiceId: string; amountMinor: number; allocatedAt: Date; reversesAllocationId: string | null }
  payment: { paymentDate: string }
}

// The BD dashboard's calculation before it moved to rules.ts (service.ts _dashboardData), kept verbatim as the reference.
function reference(inv: Inv[], allocations: Alloc[], todayDate: string) {
  return inv.reduce((sum, invoice) => {
    const rows = allocations.filter(
      (x) =>
        x.allocation.invoiceId === invoice.id &&
        x.payment.paymentDate <= todayDate &&
        new Date(x.allocation.allocatedAt).getTime() <= new Date(`${todayDate}T23:59:59.999+05:30`).getTime(),
    )
    return (
      sum +
      Math.max(
        invoice.amountMinor -
          rows.reduce((a, x) => a + (x.allocation.reversesAllocationId ? -x.allocation.amountMinor : x.allocation.amountMinor), 0),
        0,
      )
    )
  }, 0)
}

function rng(seed: number) {
  return () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31
}

describe("outstandingAsOf (BD dashboard outstanding)", () => {
  it("handles partial, full, over-, reversed, future-dated and late-allocated payments", () => {
    const today = "2026-12-16"
    const inv: Inv[] = [
      { id: "a", amountMinor: 10_000 },
      { id: "b", amountMinor: 5_000 },
      { id: "c", amountMinor: 7_000 },
      { id: "d", amountMinor: 1_000 },
    ]
    const at = (iso: string) => new Date(iso)
    const allocs: Alloc[] = [
      {
        allocation: { invoiceId: "a", amountMinor: 4_000, allocatedAt: at("2026-12-01T10:00:00Z"), reversesAllocationId: null },
        payment: { paymentDate: "2026-12-01" },
      }, // partial
      {
        allocation: { invoiceId: "b", amountMinor: 6_000, allocatedAt: at("2026-12-02T10:00:00Z"), reversesAllocationId: null },
        payment: { paymentDate: "2026-12-02" },
      }, // over-allocated → 0, never negative
      {
        allocation: { invoiceId: "c", amountMinor: 7_000, allocatedAt: at("2026-12-03T10:00:00Z"), reversesAllocationId: null },
        payment: { paymentDate: "2026-12-03" },
      },
      {
        allocation: { invoiceId: "c", amountMinor: 7_000, allocatedAt: at("2026-12-04T10:00:00Z"), reversesAllocationId: "x" },
        payment: { paymentDate: "2026-12-04" },
      }, // reversal
      {
        allocation: { invoiceId: "d", amountMinor: 1_000, allocatedAt: at("2026-12-10T10:00:00Z"), reversesAllocationId: null },
        payment: { paymentDate: "2026-12-20" },
      }, // future payment date
      {
        allocation: { invoiceId: "a", amountMinor: 1_000, allocatedAt: at("2026-12-16T18:31:00Z"), reversesAllocationId: null },
        payment: { paymentDate: "2026-12-16" },
      }, // allocated after 23:59 IST today
      {
        allocation: { invoiceId: "zz", amountMinor: 9_999, allocatedAt: at("2026-12-01T10:00:00Z"), reversesAllocationId: null },
        payment: { paymentDate: "2026-12-01" },
      }, // other currency's invoice
    ]
    expect(outstandingAsOf(inv, allocs, today)).toBe(6_000 + 0 + 7_000 + 1_000)
    expect(outstandingAsOf(inv, allocs, today)).toBe(reference(inv, allocs, today))
    expect(outstandingAsOf([], allocs, today)).toBe(0)
  })

  it("matches the previous calculation exactly on random data", () => {
    const r = rng(42)
    for (let round = 0; round < 200; round++) {
      const inv: Inv[] = Array.from({ length: Math.floor(r() * 30) }, (_, i) => ({ id: `i${i}`, amountMinor: Math.floor(r() * 1_000_000) }))
      const allocs: Alloc[] = Array.from({ length: Math.floor(r() * 60) }, () => {
        const day = 1 + Math.floor(r() * 31)
        const date = `2026-12-${String(day).padStart(2, "0")}`
        return {
          allocation: {
            invoiceId: `i${Math.floor(r() * 35)}`,
            amountMinor: Math.floor(r() * 400_000),
            allocatedAt: new Date(`${date}T${String(Math.floor(r() * 24)).padStart(2, "0")}:30:00Z`),
            reversesAllocationId: r() < 0.2 ? "rev" : null,
          },
          payment: { paymentDate: date },
        }
      })
      const today = `2026-12-${String(1 + Math.floor(r() * 31)).padStart(2, "0")}`
      expect(outstandingAsOf(inv, allocs, today)).toBe(reference(inv, allocs, today))
    }
  })
})
