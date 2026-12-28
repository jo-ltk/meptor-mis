/**
 * Safe spreadsheet reading.
 *  - .xlsx only (ZIP signature checked). .xls / .xlsm / .xlsb are refused (macros, legacy formats).
 *  - .csv decoded as UTF-8 (BOM removed), falling back to Windows-1252.
 *  - Formulas are NEVER evaluated: only the cached result stored in the file is read.
 *  - Size and row limits are enforced by the caller (settings.maxUploadMb / maxImportRows).
 *  - Hard safety limit (not a setting): an .xlsx whose contents unpack to more than XLSX_MAX_UNPACKED_BYTES, or that is
 *    not a well-formed ZIP, is refused BEFORE ExcelJS reads it, because ExcelJS unpacks the whole workbook into memory.
 */
import type ExcelJS from "exceljs"
import Papa from "papaparse"
import { normaliseKey } from "@/lib/domain"
import { kindOf } from "./column-match"
import { countKnownHeaders } from "./fields"
import { repairXlsx } from "./xlsx-repair"

export type FileKind = "xlsx" | "csv"

export type ParsedSheet = {
  name: string
  headers: string[]
  headerRowNumber: number
  /** `unread`: headers of cells whose formula has no usable saved result, so their text could not be read. */
  rows: { rowNumber: number; values: Record<string, unknown>; unread?: string[] }[]
  /** Rows beyond the limit that were not read. */
  truncated: boolean
}

export type ParsedFile = { kind: FileKind; sheets: ParsedSheet[] }

export class FileRejectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "FileRejectedError"
  }
}

/** Browser-declared types accepted per extension (browsers report CSV inconsistently; empty means "unknown"). */
const ALLOWED_MIME: Record<"xlsx" | "csv", string[]> = {
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/octet-stream", "application/zip", ""],
  csv: [
    "text/csv",
    "text/plain",
    "application/csv",
    "text/comma-separated-values",
    "application/vnd.ms-excel",
    "application/octet-stream",
    "",
  ],
}
export const CANONICAL_MIME = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv" } as const

/** Rejects a declared MIME type that does not belong to the extension (e.g. an .exe or image renamed to .csv). */
export function checkDeclaredMime(ext: "xlsx" | "csv", contentType: string | undefined) {
  const type = String(contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase()
  if (!ALLOWED_MIME[ext].includes(type))
    throw new FileRejectedError(
      `This file's type (${type.slice(0, 80)}) does not match a .${ext} file. Please export the file again as .xlsx or CSV.`,
    )
}

/**
 * Most bytes an .xlsx may unpack to. An ordinary 100,000-row export unpacks to well under 200 MB; a compressed "zip bomb"
 * of a few MB can unpack to gigabytes and exhaust the function's memory. Explicit, documented and tested
 * (tests/import-limits.test.ts); independent of the organisation's maxUploadMb / maxImportRows settings.
 */
export const XLSX_MAX_UNPACKED_BYTES = 200 * 1024 * 1024

/**
 * Total unpacked size declared in the ZIP central directory (no decompression). Throws FileRejectedError for a
 * malformed archive, ZIP64 entries (a spreadsheet never needs them) or a total above XLSX_MAX_UNPACKED_BYTES.
 */
export function checkXlsxUnpackedSize(buf: Uint8Array, max = XLSX_MAX_UNPACKED_BYTES): number {
  const damaged = () =>
    new FileRejectedError("We could not read this Excel file. It may be damaged or password-protected. Please export it again.")
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  // End of central directory record: signature 0x06054b50, within the last 22 + 65,535 bytes (comment).
  let eocd = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw damaged()
  const entries = view.getUint16(eocd + 10, true)
  const cdOffset = view.getUint32(eocd + 16, true)
  if (entries === 0xffff || cdOffset === 0xffffffff) throw damaged()
  let pos = cdOffset
  let total = 0
  for (let n = 0; n < entries; n++) {
    if (pos + 46 > buf.byteLength || view.getUint32(pos, true) !== 0x02014b50) throw damaged()
    const unpacked = view.getUint32(pos + 24, true)
    if (unpacked === 0xffffffff) throw damaged()
    total += unpacked
    if (total > max)
      throw new FileRejectedError(
        `This Excel file unpacks to more than ${Math.round(max / 1048576)} MB, which is too large to read safely. Please split it into smaller files or save it as CSV.`,
      )
    pos += 46 + view.getUint16(pos + 28, true) + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true)
  }
  return total
}

export function detectKind(filename: string, buf: Uint8Array): FileKind {
  const lower = filename.toLowerCase()
  if (lower.endsWith(".xlsx")) {
    if (!(buf[0] === 0x50 && buf[1] === 0x4b))
      throw new FileRejectedError(
        "This file is named .xlsx but is not a valid Excel workbook. Please export it again from Excel or your CRM.",
      )
    return "xlsx"
  }
  if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
    if (buf[0] === 0x50 && buf[1] === 0x4b)
      throw new FileRejectedError("This file looks like an Excel workbook. Please rename it to .xlsx or save it as CSV.")
    // Text files never contain NUL bytes; executables, images and other binaries renamed to .csv do.
    if (buf.subarray(0, 8192).includes(0))
      throw new FileRejectedError("This file is not a plain-text CSV file. In Excel choose File → Save As → CSV UTF-8.")
    return "csv"
  }
  if (/\.(xls|xlsm|xlsb|xltm)$/.test(lower)) {
    throw new FileRejectedError(
      "Old Excel (.xls) and macro-enabled files (.xlsm) are not accepted. In Excel choose File → Save As → Excel Workbook (.xlsx) or CSV.",
    )
  }
  throw new FileRejectedError("Only Excel (.xlsx) and CSV (.csv) files can be uploaded.")
}

/** Convert an ExcelJS cell value into a plain value, without evaluating formulas. */
export function cellToPlain(v: ExcelJS.CellValue): unknown {
  if (v === null || v === undefined) return null
  // A date cell with a broken number inside has no day: kept, it stopped the whole import.
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return typeof v === "string" ? v.trim() : v
  if (typeof v === "object") {
    const o = v as unknown as Record<string, unknown>
    if ("richText" in o && Array.isArray(o.richText))
      return (o.richText as { text: string }[])
        .map((r) => r.text)
        .join("")
        .trim()
    if ("formula" in o || "sharedFormula" in o) {
      const r = o.result as ExcelJS.CellValue | undefined
      if (r && typeof r === "object" && "error" in (r as object)) return null
      return r === undefined ? null : cellToPlain(r)
    }
    if ("hyperlink" in o) return typeof o.text === "string" ? o.text.trim() : cellToPlain(o.text as ExcelJS.CellValue)
    if ("text" in o) return String(o.text).trim()
    if ("error" in o) return null
  }
  return String(v)
}

/** A formula that was never calculated, or that ended in an error such as #N/A: the cell looks filled in Excel, but there is nothing to read. */
function isUnreadFormula(v: ExcelJS.CellValue): boolean {
  if (typeof v !== "object" || v === null) return false
  if ("error" in v) return true
  if (!("formula" in v) && !("sharedFormula" in v)) return false
  const result = (v as { result?: unknown }).result
  return result === undefined || result === null || (typeof result === "object" && "error" in result)
}

function isEmpty(v: unknown) {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "")
}

function uniqueHeaders(raw: unknown[]): string[] {
  const seen = new Map<string, number>()
  return raw.map((h, i) => {
    let name = isEmpty(h) ? `Column ${i + 1}` : String(h instanceof Date ? h.toISOString().slice(0, 10) : h).trim()
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1
    seen.set(name.toLowerCase(), n)
    if (n > 1) name = `${name} (${n})`
    return name
  })
}

/** One stray cell at the far right makes a sheet 16,384 columns wide, and every row is read at full width. */
const MAX_COLUMNS = 500

/** How many rows from the top may hold a title, a logo or an address before the headings. */
const HEADER_SEARCH_ROWS = 20

const looksLikeData = (cells: unknown[]) => cells.some((c) => ["phone", "email"].includes(kindOf(c)))

/** Index of the heading row and whether the sheet has one at all (a list can start straight with a person). */
function findHeader(matrix: { cells: unknown[] }[]): { index: number; headerless: boolean } {
  // First row with at least two non-empty cells (or one, for single-column files).
  let index = matrix.findIndex((r) => r.cells.filter((c) => !isEmpty(c)).length >= 2)
  if (index < 0) index = matrix.findIndex((r) => r.cells.some((c) => !isEmpty(c)))
  if (index < 0) return { index, headerless: false }
  // A title row can also fill two cells: a later row with more headings we know is the real one.
  let known = countKnownHeaders(matrix[index].cells)
  matrix.slice(0, HEADER_SEARCH_ROWS).forEach((r, i) => {
    const n = countKnownHeaders(r.cells)
    if (n >= 2 && n > known && !looksLikeData(r.cells)) {
      index = i
      known = n
    }
  })
  return { index, headerless: known === 0 && looksLikeData(matrix[index].cells) }
}

/** A row that is only a serial number ("7" in the first column of a pre-numbered sheet) holds nothing to import. */
const onlySerial = (cells: unknown[]) =>
  cells.length > 1 && cells.slice(1).every(isEmpty) && /^\d{1,5}[.)]?$/.test(String(cells[0] ?? "").trim())

/**
 * Day/month order of typed dates such as 03/04/2026, from the dates that can only be read one way.
 * `sure` is false when the sheet has such dates but none of them settles the order (day/month is assumed then).
 */
export function inferDateFormat(rows: ParsedSheet["rows"]): { dateFormat: "DMY" | "MDY"; sure: boolean } {
  let dayFirst = 0
  let monthFirst = 0
  let seen = 0
  for (const { values } of rows)
    for (const v of Object.values(values)) {
      const m = typeof v === "string" && /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:\s.*)?$/.exec(v)
      if (!m) continue
      seen++
      if (+m[1] > 12 && +m[2] <= 12) dayFirst++
      else if (+m[2] > 12 && +m[1] <= 12) monthFirst++
    }
  return { dateFormat: monthFirst > 0 && dayFirst === 0 ? "MDY" : "DMY", sure: seen === 0 || (dayFirst > 0) !== (monthFirst > 0) }
}

/** Build a sheet from a matrix of row arrays (index 0 = first row). */
export function sheetFromMatrix(
  name: string,
  matrix: { rowNumber: number; cells: unknown[]; unread?: number[] }[],
  maxRows: number,
): ParsedSheet {
  const { index: hIdx, headerless } = findHeader(matrix)
  if (hIdx < 0) return { name, headers: [], headerRowNumber: 0, rows: [], truncated: false }
  const headerCells = headerless ? [] : matrix[hIdx].cells
  // As wide as the widest row: a column without a heading is still the client's data ("Column 5").
  let width = 0
  for (const { cells } of matrix.slice(hIdx)) for (let c = cells.length; c > width; c--) if (!isEmpty(cells[c - 1])) width = c
  if (width > MAX_COLUMNS)
    throw new FileRejectedError(
      `The sheet "${name}" is ${width} columns wide; a list can have ${MAX_COLUMNS} at most. Delete the columns you do not need, save the file and choose it again.`,
    )
  const headers = uniqueHeaders(Array.from({ length: width }, (_, c) => headerCells[c]))
  const rows: ParsedSheet["rows"] = []
  let truncated = false
  const heading = headerCells.map(normaliseKey).join("|")
  for (let i = headerless ? hIdx : hIdx + 1; i < matrix.length; i++) {
    const { rowNumber, cells, unread } = matrix[i]
    if (cells.every(isEmpty) || onlySerial(cells)) continue
    // Headings printed again on every page of an export.
    if (!headerless && cells.map(normaliseKey).join("|") === heading) continue
    if (rows.length >= maxRows) {
      truncated = true
      break
    }
    const values: Record<string, unknown> = {}
    headers.forEach((h, j) => {
      const c = cells[j]
      values[h] = isEmpty(c) ? null : c
    })
    const unreadHeaders = unread?.flatMap((c) => headers[c] ?? [])
    rows.push({ rowNumber, values, ...(unreadHeaders?.length ? { unread: unreadHeaders } : {}) })
  }
  return { name, headers, headerRowNumber: headerless ? 0 : matrix[hIdx].rowNumber, rows, truncated }
}

type Matrix = { rowNumber: number; cells: unknown[]; unread: number[] }[]

/** Every visible sheet as it stands, with whatever is above its headings. */
export async function readXlsx(buf: Uint8Array, maxRows = 20000): Promise<{ name: string; matrix: Matrix }[]> {
  checkXlsxUnpackedSize(buf)
  // Loaded with the first workbook: every action and API route imports this file, and each cold start paid for the Excel library.
  const { Workbook } = (await import("exceljs")).default
  let wb = new Workbook()
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
  } catch {
    // Often a sound workbook written by another tool than Excel: read it again without the parts ExcelJS trips over.
    try {
      wb = new Workbook()
      await wb.xlsx.load(repairXlsx(buf, XLSX_MAX_UNPACKED_BYTES) as unknown as ArrayBuffer)
    } catch {
      throw new FileRejectedError("We could not read this Excel file. It may be damaged or password-protected. Please export it again.")
    }
  }
  const sheets: { name: string; matrix: Matrix }[] = []
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== "visible") return // skip hidden sheets
    const matrix: Matrix = []
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (matrix.length > maxRows + 50) return
      const vals = row.values as ExcelJS.CellValue[] // 1-based
      const cells: unknown[] = []
      const unread: number[] = []
      // Refused here, not only after reading: every row is held at full width, and a wide one in each row exhausts the memory.
      if (vals.length - 1 > MAX_COLUMNS && vals.slice(MAX_COLUMNS + 1).some((v) => !isEmpty(cellToPlain(v))))
        throw new FileRejectedError(
          `The sheet "${ws.name}" is more than ${MAX_COLUMNS} columns wide; a list can have ${MAX_COLUMNS} at most. Delete the columns you do not need, save the file and choose it again.`,
        )
      for (let c = 1; c < Math.min(vals.length, MAX_COLUMNS + 1); c++) {
        cells.push(cellToPlain(vals[c]))
        if (isUnreadFormula(vals[c])) unread.push(c - 1)
      }
      matrix.push({ rowNumber, cells, unread })
    })
    sheets.push({ name: ws.name, matrix })
  })
  if (!sheets.length) throw new FileRejectedError("This workbook has no visible worksheets.")
  return sheets
}

export const parseXlsx = async (buf: Uint8Array, maxRows = 20000): Promise<ParsedSheet[]> =>
  (await readXlsx(buf, maxRows)).map((x) => sheetFromMatrix(x.name, x.matrix, maxRows))

export function decodeText(buf: Uint8Array): string {
  let text = new TextDecoder("utf-8", { fatal: false }).decode(buf)
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf)
  return text.replace(/^﻿/, "")
}

export function parseCsv(buf: Uint8Array, maxRows = 20000): ParsedSheet[] {
  const text = decodeText(buf)
  // Keep empty lines so row numbers match the line numbers the user sees in Excel / a text editor.
  const res = Papa.parse<string[]>(text, { skipEmptyLines: false, dynamicTyping: false })
  if (res.errors.length && !res.data.length)
    throw new FileRejectedError("We could not read this CSV file. Please check that it is a comma-separated file.")
  const matrix = res.data.map((cells, i) => ({ rowNumber: i + 1, cells: cells.map((c) => (typeof c === "string" ? c.trim() : c)) }))
  return [sheetFromMatrix("CSV", matrix, maxRows)]
}

export async function parseFile(filename: string, buf: Uint8Array, maxRows = 20000): Promise<ParsedFile> {
  const kind = detectKind(filename, buf)
  const sheets = kind === "xlsx" ? await parseXlsx(buf, maxRows) : parseCsv(buf, maxRows)
  return { kind, sheets }
}
