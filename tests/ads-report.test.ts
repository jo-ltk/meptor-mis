import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import ExcelJS from "exceljs"
import { readAdsReport } from "@/lib/ads/report"
import { reportRows } from "@/lib/ads/report-file"
import { recentMonths } from "@/lib/ads/spend-changes"

const file = async (text: string | Uint8Array, name = "report.csv") =>
  reportRows(name, typeof text === "string" ? new TextEncoder().encode(text) : text)
const google = async (text: string | Uint8Array, name?: string) => readAdsReport(await file(text, name), "google", "INR")
const meta = async (text: string | Uint8Array, name?: string) => readAdsReport(await file(text, name), "meta", "INR")
const error = (r: ReturnType<typeof readAdsReport>) => (r.ok ? "" : r.error)

describe("Google Ads report", () => {
  it("one month: the dates stand in the title lines, and the total lines are not counted again", async () => {
    const text =
      'Campaign report\n"1 November 2026 - 30 November 2026"\nCampaign,Currency code,Clicks,Cost\nNurses,INR,120,"8,400.25"\nPayroll,INR,30,"1,600.00"\nTotal: Campaigns,INR,150,"10,000.25"\nTotal: Account,INR,150,"10,000.25"\n'
    expect(await google(text)).toEqual({ ok: true, months: [{ month: "2026-11", amount: 10000.25 }] })
  })
  it("split by month or by day", async () => {
    expect(await google("Report\nCampaign,Month,Cost\nA,November 2026,100\nB,November 2026,50\nA,October 2026,20\n")).toEqual({
      ok: true,
      months: [
        { month: "2026-11", amount: 150 },
        { month: "2026-10", amount: 20 },
      ],
    })
    expect(await google("Day,Cost\n2026-11-03,1.10\n2026-11-04,2.20\n")).toEqual({ ok: true, months: [{ month: "2026-11", amount: 3.3 }] })
  })
  it("the 'Excel .csv' download: UTF-16 with tabs", async () => {
    const text = "\ufeffReport\nNovember 1, 2026 - November 30, 2026\nCampaign\tCurrency code\tCost\nA\tINR\t1,250.00\n"
    expect(await google(new Uint8Array(Buffer.from(text, "utf16le")))).toEqual({ ok: true, months: [{ month: "2026-11", amount: 1250 }] })
  })
  it("a campaign that is called Total Care is still counted", async () => {
    expect(await google("Campaign,Month,Cost\nTotal Care,2026-11-01,70\nTotal: Campaigns,2026-11-01,70\n")).toMatchObject({
      months: [{ amount: 70 }],
    })
  })
})

describe("Meta Ads report", () => {
  it("one month from the reporting dates, without the summary line", async () => {
    const text =
      "Campaign name,Reach,Amount spent (INR),Reporting starts,Reporting ends\n,900,300,2026-11-01,2026-11-30\nA,500,100,2026-11-01,2026-11-30\nB,400,200,2026-11-01,2026-11-30\n"
    expect(await meta(text)).toEqual({ ok: true, months: [{ month: "2026-11", amount: 300 }] })
  })
  it("says so when the report covers only a part of the month", async () => {
    expect(await meta("Campaign name,Amount spent (INR),Reporting starts,Reporting ends\nA,100,2026-12-01,2026-12-15\n")).toEqual({
      ok: true,
      months: [{ month: "2026-12", amount: 100, part: { from: "2026-12-01", to: "2026-12-15" } }],
    })
  })
  it("reads the Excel download", async () => {
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet("Raw Data Report").addRows([
      ["Campaign name", "Month", "Amount spent (INR)"],
      ["A", "2026-11-01 - 2026-11-30", 410.5],
      ["A", "2026-10-01 - 2026-10-31", 89.5],
    ])
    expect(await meta(new Uint8Array(await wb.xlsx.writeBuffer()), "meta.xlsx")).toEqual({
      ok: true,
      months: [
        { month: "2026-11", amount: 410.5 },
        { month: "2026-10", amount: 89.5 },
      ],
    })
  })
})

describe("what it refuses instead of guessing", () => {
  it("one total for several months", async () => {
    expect(error(await meta("Campaign name,Amount spent (INR),Reporting starts,Reporting ends\nA,100,2026-10-01,2026-11-30\n"))).toMatch(
      /several months.*Month/,
    )
  })
  it("another currency", async () => {
    expect(error(await meta("Month,Reach,Amount spent (USD)\n2026-11-01,5,100\n"))).toMatch(/USD.*INR/)
    expect(error(await google("Month,Currency code,Cost\n2026-11-01,USD,100\n"))).toMatch(/USD.*INR/)
  })
  it("the other platform's report, a file without spend, and one without dates", async () => {
    expect(error(await google("Month,Amount spent (INR)\n2026-11-01,100\n"))).toMatch(/Meta Ads report/)
    expect(error(await meta("Name,Phone\nAsha,98470\n"))).toMatch(/No spend column/)
    expect(error(await google("Campaign,Cost\nA,100\n"))).toMatch(/which month/)
    // 03/04/2026 is March or April, depending on who wrote it.
    expect(error(await google("Day,Cost\n03/04/2026,100\n"))).toMatch(/which month/)
  })
})

it("the month tiles go back over the new year", () =>
  expect(recentMonths("2027-02", 4)).toEqual(["2027-02", "2027-01", "2026-12", "2026-11"]))
