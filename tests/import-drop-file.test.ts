import { describe, expect, it } from "vitest"
import { checkDrag, checkDrop } from "@/lib/imports/drop-file"

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

describe("dragging a file over the import page", () => {
  it("welcomes Excel, CSV (also as Windows names it) and types the browser does not know", () => {
    for (const type of [XLSX, "text/csv", "application/vnd.ms-excel", ""]) expect(checkDrag([type]).ok).toBe(true)
    expect(checkDrag([]).ok).toBe(true)
  })
  it("says what a wrong file is", () => {
    expect(checkDrag(["application/pdf"])).toMatchObject({ ok: false, hint: expect.stringContaining("a PDF") })
    expect(checkDrag(["image/png"])).toMatchObject({ ok: false, hint: expect.stringContaining("a picture") })
    expect(checkDrag(["application/vnd.ms-excel.sheet.macroEnabled.12"])).toMatchObject({
      ok: false,
      hint: expect.stringContaining("macros"),
    })
  })
  it("takes one file at a time", () => {
    expect(checkDrag([XLSX, XLSX])).toMatchObject({ ok: false, title: "One file at a time" })
    expect(checkDrop(["a.xlsx", "b.xlsx"])).toMatchObject({ ok: false, title: "One file at a time" })
  })
  it("settles the file by its name on the drop", () => {
    expect(checkDrop(["Leads.XLSX"]).ok).toBe(true)
    expect(checkDrop(["leads.csv"]).ok).toBe(true)
    expect(checkDrop(["old.xls"])).toMatchObject({ ok: false, hint: expect.stringContaining("Save As") })
    expect(checkDrop(["a folder"]).ok).toBe(false)
  })
})
