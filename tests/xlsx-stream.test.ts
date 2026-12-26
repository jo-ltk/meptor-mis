/**
 * The streaming Excel writer: the file must open in ExcelJS and in our own import, keep every value, survive the texts that break
 * workbooks (control characters, very long cells, formulas), and never end quietly when reading the rows fails half way.
 */
import ExcelJS from "exceljs"
import { describe, expect, it } from "vitest"
import { fileStream, toCsv, toXlsx, type OpenSheet } from "@/lib/export"

const open = async (file: Buffer | ArrayBuffer) => {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(file as ArrayBuffer)
  return wb
}
const columns = [{ key: "name", header: "Name", width: 32 }, { key: "amount", header: "Amount", numFmt: "#,##0.00" }, { key: "note", header: "Note" }]
const odd = ["അനിൽ കുമാർ", "🙂 Priya", "محمد علي", `O'Brien "Test" <b>&amp;`, "two\nlines", " spaces "]

describe("streaming Excel writer", () => {
  it("keeps texts, numbers, title, notes, widths, number format and the frozen header", async () => {
    const rows = odd.map((name, i) => ({ name, amount: i * 1000.25 - 500, note: i % 2 ? null : "x" }))
    const wb = await open(await toXlsx([{ name: "Leads: all/any", title: "Leads", notes: ["Note one", "Note two"], columns, rows }, { name: "Empty", columns, rows: [] }]))
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Leads  all any", "Empty"])
    const ws = wb.worksheets[0]
    expect([ws.getCell("A1").value, ws.getCell("A2").value, ws.getCell("A3").value]).toEqual(["Leads", "Note one", "Note two"])
    expect(ws.getRow(5).values).toEqual([undefined, "Name", "Amount", "Note"])
    expect(ws.getColumn(1).width).toBe(32)
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 5 })
    expect(ws.getCell("B7").numFmt).toBe("#,##0.00")
    odd.forEach((name, i) => {
      expect(ws.getCell(6 + i, 1).value).toBe(name)
      expect(ws.getCell(6 + i, 2).value).toBe(i * 1000.25 - 500)
    })
    expect(wb.worksheets[1].getRow(1).values).toEqual([undefined, "Name", "Amount", "Note"])
  })

  it("makes a sound file of control characters, over-long cells and formulas", async () => {
    const wb = await open(await toXlsx([{ name: "S", columns, rows: [{ name: "Bell\u0007\u000b\u0000", note: "x".repeat(40_000), amount: NaN }, { name: "=1+1" }] }]))
    const ws = wb.worksheets[0]
    expect(ws.getCell("A2").value).toBe("Bell")
    expect(String(ws.getCell("C2").value)).toHaveLength(32_767)
    expect(ws.getCell("B2").value).toBeNull()
    expect(ws.getCell("A3").value).toBe("'=1+1")
  })

  it("writes rows that arrive in pages, in Excel and in CSV", async () => {
    const pages = (): OpenSheet => ({
      name: "S",
      columns,
      rows: (async function* () {
        for (let p = 0; p < 3; p++) yield Array.from({ length: 700 }, (_, i) => ({ name: `P${p}-${i}`, amount: i }))
      })(),
    })
    const wb = await open(await new Response(fileStream([pages()], "xlsx", () => {})).arrayBuffer())
    expect(wb.worksheets[0].rowCount).toBe(2_101)
    expect(wb.worksheets[0].getCell("A2101").value).toBe("P2-699")
    const text = await new Response(fileStream([pages()], "csv", () => {})).text()
    const all = [0, 1, 2].flatMap((p) => Array.from({ length: 700 }, (_, i) => ({ name: `P${p}-${i}`, amount: i })))
    expect("\ufeff" + text.replace(/^\ufeff/, "")).toBe(toCsv(columns, all))
  })

  it("fails the download when reading the rows fails half way", async () => {
    let heard: unknown
    const rows = (async function* () {
      yield [{ name: "first" }]
      throw new Error("connection lost")
    })()
    const body = fileStream([{ name: "S", columns, rows }], "xlsx", (e) => (heard = e))
    await expect(new Response(body).arrayBuffer()).rejects.toThrow()
    expect((heard as Error).message).toBe("connection lost")
  })
})
