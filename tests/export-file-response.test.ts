/**
 * Report downloads (Reports page, Weekly/Monthly Export menu): the response must be a real file download on every browser,
 * phones included – correct content type, an attachment disposition with a safe ASCII filename, no caching, and a CSV that
 * Excel opens as UTF-8 with formula injection neutralised.
 */
import { describe, expect, it } from "vitest"
import { fileResponse, toCsv } from "@/lib/export"

describe("export file responses", () => {
  it("sends Excel files as an attachment with the xlsx content type", async () => {
    const res = fileResponse(Buffer.from("xlsx-bytes"), "Weekly MIS 2026-12-14.xlsx", "xlsx")
    expect(res.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="Weekly MIS 2026-12-14.xlsx"')
    expect(res.headers.get("cache-control")).toBe("private, no-store")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("xlsx-bytes")
  })

  it("sends CSV as UTF-8 with a BOM and strips unsafe filename characters", async () => {
    const csv = toCsv([{ key: "name", header: "Name" }], [{ name: "=HYPERLINK(1)" }, { name: "Asha" }])
    const res = fileResponse(csv, 'Leads "Q4"/2026\r\n.csv', "csv")
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8")
    const disposition = res.headers.get("content-disposition") ?? ""
    expect(disposition).toMatch(/^attachment; filename="[\w.\- ()]+"$/)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const body = new TextDecoder().decode(bytes)
    expect(body).toContain("Name")
    expect(body).not.toMatch(/^=HYPERLINK/m)
  })
})
