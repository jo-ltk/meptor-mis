/**
 * Import template cache: built once per organisation + settings version, never shared between organisations, rebuilt
 * when the settings it depends on change, and the ETag lets a browser revalidate (304) without a rebuild.
 */
import ExcelJS from "exceljs"
import { beforeEach, describe, expect, it } from "vitest"
import * as tpl from "@/lib/imports/template"

const input = (over: Partial<tpl.TemplateInput> = {}): tpl.TemplateInput => ({
  stages: [
    { leadType: "candidate", label: "New Enquiry", rank: 1, category: "open", isActive: true },
    { leadType: "candidate", label: "Joined", rank: 2, category: "won", isActive: true },
  ],
  sources: [{ name: "Website", isActive: true }],
  lookups: {},
  currencies: ["INR"],
  ...over,
})

beforeEach(() => tpl.clearTemplateCache())

describe("template cache", () => {
  it("builds once and serves the same file to the same organisation", async () => {
    const a = await tpl.templateFor("org-a", input())
    const b = await tpl.templateFor("org-a", input())
    expect(a.cached).toBe(false)
    expect(b.cached).toBe(true)
    expect(b.etag).toBe(a.etag)
    expect(Buffer.compare(a.body, b.body)).toBe(0)
  })

  it("never shares a file between organisations, even with identical settings", async () => {
    await tpl.templateFor("org-a", input())
    const other = await tpl.templateFor("org-b", input())
    expect(other.cached).toBe(false)
  })

  it("a settings change gives a new ETag and a freshly built file containing the change", async () => {
    const before = await tpl.templateFor("org-a", input())
    const after = await tpl.templateFor(
      "org-a",
      input({
        sources: [
          { name: "Website", isActive: true },
          { name: "Referral Partner", isActive: true },
        ],
      }),
    )
    expect(after.cached).toBe(false)
    expect(after.etag).not.toBe(before.etag)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(after.body as unknown as ArrayBuffer)
    const sources = wb
      .getWorksheet("Instructions")!
      .getSheetValues()
      .flat()
      .filter((v) => typeof v === "string" && v.includes("Referral Partner"))
    expect(sources.length).toBeGreaterThan(0)
    // Back to the old settings: same ETag as before (content-addressed), rebuilt because the old version was dropped.
    const again = await tpl.templateFor("org-a", input())
    expect(again.etag).toBe(before.etag)
  })

  it("the hash covers every input the file uses", () => {
    const base = tpl.templateHash(input())
    expect(tpl.templateHash(input({ currencies: ["INR", "USD"] }))).not.toBe(base)
    expect(tpl.templateHash(input({ lookups: { service_types: ["Payroll"] } }))).not.toBe(base)
    expect(
      tpl.templateHash(input({ stages: [{ leadType: "candidate", label: "New Enquiry", rank: 1, category: "open", isActive: false }] })),
    ).not.toBe(base)
  })
})
