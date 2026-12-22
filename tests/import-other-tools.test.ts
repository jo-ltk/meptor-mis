/** QA report 2026-12-22, item 1: our own template, filled in and saved by a tool other than Excel, could not be imported. */
import { createRequire } from "node:module"
import ExcelJS from "exceljs"
import { beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
import { FileRejectedError, parseXlsx } from "@/lib/imports/parse"
import { buildTemplate } from "@/lib/imports/template"

type Zip = {
  files: Record<string, unknown>
  file(name: string): { async(type: "string"): Promise<string> }
  file(name: string, data: string): void
  remove(name: string): void
  generateAsync(o: { type: "uint8array"; compression?: string }): Promise<Uint8Array>
}
// ExcelJS's own zip library, only to rearrange files here.
const JSZip = createRequire(createRequire(import.meta.url).resolve("exceljs"))("jszip") as { loadAsync(b: Uint8Array): Promise<Zip> }

const DATE = new Date(Date.UTC(2026, 11, 18))
let filled: Uint8Array

beforeAll(async () => {
  const template = await buildTemplate({
    stages: [{ leadType: "candidate", label: "New Enquiry", rank: 1, category: "open", isActive: true }],
    sources: [{ name: "Google Ads", isActive: true }],
    lookups: {},
    currencies: ["INR"],
  })
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(template as unknown as ArrayBuffer)
  const ws = wb.getWorksheet("Candidate Leads")!
  ws.getRow(2).getCell(1).value = "QA-1"
  ws.getRow(2).getCell(2).value = "Asha <Nair> & Co"
  ws.getRow(2).getCell(3).value = DATE
  ws.getRow(2).getCell(3).numFmt = "dd/mm/yyyy"
  filled = new Uint8Array(await wb.xlsx.writeBuffer())
})

async function rewritten(change: (zip: Zip, each: (name: RegExp, f: (xml: string) => string) => Promise<void>) => Promise<void>) {
  const zip = await JSZip.loadAsync(filled)
  await change(zip, async (name, f) => {
    for (const k of Object.keys(zip.files)) if (name.test(k) && !k.endsWith("/")) zip.file(k, f(await zip.file(k).async("string")))
  })
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })
}
const cells = async (file: Uint8Array) => {
  const sheet = (await parseXlsx(file)).find((s) => s.name === "Candidate Leads")!
  return sheet.rows.map((r) => Object.values(r.values).slice(0, 3))
}

describe("workbooks saved by other tools", () => {
  it("reads the filled template as saved by Excel", async () => {
    expect(await cells(filled)).toEqual([["QA-1", "Asha <Nair> & Co", DATE]])
  })
  it("cell notes stored in xl/comments/ (openpyxl)", async () => {
    const file = await rewritten(async (zip, each) => {
      for (const k of Object.keys(zip.files)) {
        const n = k.match(/^xl\/comments(\d+)\.xml$/)?.[1]
        if (!n) continue
        zip.file(`xl/comments/comment${n}.xml`, await zip.file(k).async("string"))
        zip.remove(k)
      }
      await each(/worksheets\/_rels\//, (x) => x.replace(/\.\.\/comments(\d+)\.xml/g, "/xl/comments/comment$1.xml"))
    })
    await expect(new ExcelJS.Workbook().xlsx.load(file as unknown as ArrayBuffer)).rejects.toThrow() // the library alone cannot
    expect(await cells(file)).toEqual([["QA-1", "Asha <Nair> & Co", DATE]])
  })
  it("no style sheet: values are read (a date without a format is its number)", async () => {
    const file = await rewritten(async (zip) => zip.remove("xl/styles.xml"))
    expect((await cells(file))[0].slice(0, 2)).toEqual(["QA-1", "Asha <Nair> & Co"])
  })
  it("XML with a namespace prefix", async () => {
    const file = await rewritten((_zip, each) =>
      each(/^xl\/(worksheets\/sheet\d+|workbook|sharedStrings)\.xml$/, (x) =>
        x.replace(/<(\/?)([a-zA-Z])/g, "<$1x:$2").replace(/ xmlns="/, ' xmlns:x="'),
      ),
    )
    expect(await cells(file)).toEqual([["QA-1", "Asha <Nair> & Co", DATE]])
  })
  it("a file that really is damaged is still refused with a clear message", async () => {
    const file = await rewritten(async (zip) => zip.remove("xl/workbook.xml"))
    await expect(parseXlsx(file)).rejects.toBeInstanceOf(FileRejectedError)
  })
})
