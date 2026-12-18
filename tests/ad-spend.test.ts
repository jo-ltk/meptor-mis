import { describe, expect, it } from "vitest"
import { adMetrics, overlapDays, spendInRange } from "@/lib/ads/spend"

describe("ad spend spread over a report period", () => {
  it("counts the days of a month inside the period", () => {
    expect(overlapDays("2026-03-01", { from: "2026-03-01", to: "2026-03-31" })).toBe(31)
    expect(overlapDays("2026-03-01", { from: "2026-03-10", to: "2026-03-16" })).toBe(7)
    expect(overlapDays("2026-02-01", { from: "2026-01-15", to: "2026-04-30" })).toBe(28)
    expect(overlapDays("2026-03-01", { from: "2026-04-01", to: "2026-04-30" })).toBe(0)
  })

  it("gives the exact amount for whole months", () => {
    const rows = [
      { periodStart: "2026-03-01", amount: 31000 },
      { periodStart: "2026-04-01", amount: 12000 },
    ]
    expect(spendInRange(rows, { from: "2026-03-01", to: "2026-04-30" })).toBe(43000)
    expect(spendInRange(rows, { from: "2026-04-01", to: "2026-04-30" })).toBe(12000)
  })

  it("takes a share of the month for a partial period", () => {
    expect(spendInRange([{ periodStart: "2026-03-01", amount: 31000 }], { from: "2026-03-10", to: "2026-03-16" })).toBe(7000)
    // Leap year February: 29 days.
    expect(spendInRange([{ periodStart: "2028-02-01", amount: 2900 }], { from: "2028-02-01", to: "2028-02-10" })).toBe(1000)
  })

  it("ignores months outside the period", () => {
    expect(spendInRange([{ periodStart: "2025-12-01", amount: 5000 }], { from: "2026-01-01", to: "2026-03-31" })).toBe(0)
  })
})

describe("ad metrics", () => {
  it("works out cost per lead, cost per placement and return on spend", () => {
    expect(adMetrics({ spend: 50000, leads: 200, placements: 10, income: 125000 })).toMatchObject({
      costPerLead: 250,
      costPerPlacement: 5000,
      returnOnSpend: 2.5,
    })
  })

  it("leaves a figure empty instead of dividing by zero", () => {
    expect(adMetrics({ spend: 0, leads: 200, placements: 10, income: 5000 })).toMatchObject({
      costPerLead: null,
      costPerPlacement: null,
      returnOnSpend: null,
    })
    expect(adMetrics({ spend: 1000, leads: 0, placements: 0, income: 0 })).toMatchObject({
      costPerLead: null,
      costPerPlacement: null,
      returnOnSpend: null,
    })
  })
})
