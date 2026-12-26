import { describe, expect, it } from "vitest"
import { bdMoneyExtras } from "@/lib/business-development/money-summary"
import { summariseAnalytics, type AnalyticsLead } from "@/lib/reporting/business-analytics"

const lead = (patch: Partial<AnalyticsLead>): AnalyticsLead => ({
  leadType: "candidate",
  platform: "google",
  sourceName: "Google Ads",
  stageLabel: "New Enquiry",
  stageCategory: "open",
  enquiryDate: "2026-12-05",
  ...patch,
})

describe("business performance analytics filters", () => {
  const rows = [
    lead({}),
    lead({ platform: "meta", sourceName: "Facebook", stageLabel: "Joined", stageCategory: "won", enquiryDate: "2026-12-20" }),
    lead({ leadType: "employer", stageLabel: "Joined", stageCategory: "won", enquiryDate: "2026-11-30" }),
    lead({ stageLabel: "Rejected", stageCategory: "lost" }),
  ]
  const all = { from: "2026-12-01", to: "2026-12-31", source: "all", stage: "all" }

  it("filters by date range and summarises source, stage and conversion", () => {
    const r = summariseAnalytics(rows, all)
    expect(r.total).toBe(3)
    expect(r.won).toBe(1)
    expect(r.lost).toBe(1)
    expect(r.open).toBe(1)
    expect(r.conversionPct).toBe(33.3)
    expect(r.bySource).toEqual([
      { label: "Google", count: 2 },
      { label: "Meta", count: 1 },
    ])
  })

  it("filters by source and by stage together", () => {
    expect(summariseAnalytics(rows, { ...all, source: "meta" }).total).toBe(1)
    expect(summariseAnalytics(rows, { ...all, stage: "Joined" }).total).toBe(1)
    expect(summariseAnalytics(rows, { ...all, source: "google", stage: "Joined" }).total).toBe(0)
    expect(summariseAnalytics(rows, { ...all, source: "google", stage: "Joined" }).conversionPct).toBeNull()
  })
})

describe("BD money summary for MIS", () => {
  it("quoted excludes drafts and out-of-period quotes; payments received is net of reversals", () => {
    const quotes = [
      { id: "q1", quoteDate: "2026-12-03", status: "Sent", amountMinor: 100_000, currency: "INR" },
      { id: "q2", quoteDate: "2026-12-04", status: "Draft", amountMinor: 50_000, currency: "INR" },
      { id: "q3", quoteDate: "2026-11-04", status: "Accepted", amountMinor: 70_000, currency: "INR" },
      { id: "q4", quoteDate: "2026-12-05", status: "Sent", amountMinor: 2_000, currency: "USD" },
    ]
    const payments = [
      { paymentDate: "2026-12-10", amountMinor: 40_000, currency: "INR", reversesPaymentId: null },
      { paymentDate: "2026-12-12", amountMinor: 10_000, currency: "INR", reversesPaymentId: "p0" },
      { paymentDate: "2027-01-02", amountMinor: 99_000, currency: "INR", reversesPaymentId: null },
    ]
    const rows = bdMoneyExtras(quotes, new Set(["q3"]), payments, "2026-12-01", "2026-12-31")
    expect(rows).toEqual([
      {
        currency: "INR",
        quotedMinor: 100_000,
        quotedCount: 1,
        acceptedQuotedMinor: 70_000,
        paymentsReceivedMinor: 30_000,
        paymentsReceivedCount: 1,
      },
      { currency: "USD", quotedMinor: 2_000, quotedCount: 1, acceptedQuotedMinor: 0, paymentsReceivedMinor: 0, paymentsReceivedCount: 0 },
    ])
  })
})

describe("enquiries counted by the database", () => {
  it("give the same figures as one row per enquiry", () => {
    const f = { from: "2026-01-01", to: "2026-12-31", source: "all", stage: "all" }
    const lead = (stageLabel: string, stageCategory: string, platform = "google"): AnalyticsLead => ({ leadType: "candidate", platform, sourceName: null, stageLabel, stageCategory, enquiryDate: "2026-05-01" })
    const each = [lead("Joined", "won"), lead("Joined", "won"), lead("New", "open"), lead("Lost", "lost", "meta")]
    const counted = [{ ...lead("Joined", "won"), n: 2 }, { ...lead("New", "open"), n: 1 }, lead("Lost", "lost", "meta")]
    expect(summariseAnalytics(counted, f)).toEqual(summariseAnalytics(each, f))
    expect(summariseAnalytics(counted, f)).toMatchObject({ total: 4, won: 2, lost: 1, open: 1, conversionPct: 50 })
  })
})
