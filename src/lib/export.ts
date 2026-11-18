/**
 * Excel / CSV writers with spreadsheet formula-injection protection: any text cell starting with
 * = + - @ (or tab / carriage return) is prefixed with an apostrophe so Excel shows it as text.
 */
import ExcelJS from "exceljs"
import Papa from "papaparse"

export type Column = { key: string; header: string; width?: number; numFmt?: string }
export type SheetSpec = { name: string; columns: Column[]; rows: Record<string, unknown>[]; title?: string; notes?: string[] }

export function safeCell(v: unknown): unknown {
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) return `'${v}`
  return v
}

function sheetName(n: string) {
  return n.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet"
}

export async function toXlsx(sheets: SheetSpec[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = "Meptor MIS"
  wb.created = new Date()
  for (const spec of sheets) {
    const ws = wb.addWorksheet(sheetName(spec.name))
    let start = 1
    if (spec.title) {
      ws.getCell(1, 1).value = safeCell(spec.title) as string
      ws.getCell(1, 1).font = { bold: true, size: 13 }
      start = 2
      for (const n of spec.notes ?? []) {
        ws.getCell(start, 1).value = safeCell(n) as string
        ws.getCell(start, 1).font = { italic: true, color: { argb: "FF5B6B70" } }
        start++
      }
      start++
    }
    const header = ws.getRow(start)
    spec.columns.forEach((c, i) => {
      header.getCell(i + 1).value = c.header
      ws.getColumn(i + 1).width = c.width ?? Math.min(Math.max(c.header.length + 2, 12), 48)
      if (c.numFmt) ws.getColumn(i + 1).numFmt = c.numFmt
    })
    header.font = { bold: true, color: { argb: "FFFFFFFF" } }
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF26565D" } }
    spec.rows.forEach((r, j) => {
      const row = ws.getRow(start + 1 + j)
      spec.columns.forEach((c, i) => {
        const v = r[c.key]
        row.getCell(i + 1).value = (v === undefined ? null : safeCell(v)) as ExcelJS.CellValue
      })
    })
    ws.views = [{ state: "frozen", ySplit: start }]
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

export function toCsv(columns: Column[], rows: Record<string, unknown>[]): string {
  const data = rows.map((r) => columns.map((c) => safeCell(r[c.key] ?? "")))
  return "﻿" + Papa.unparse({ fields: columns.map((c) => c.header), data })
}

export function fileResponse(body: Buffer | string, filename: string, type: "xlsx" | "csv") {
  const ct = type === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8"
  const safe = filename.replace(/[^\w.\- ()]/g, "_")
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: {
      "content-type": ct,
      "content-disposition": `attachment; filename="${safe}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  })
}
