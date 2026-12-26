/**
 * Excel / CSV writers with spreadsheet formula-injection protection: any text cell starting with
 * = + - @ (or tab / carriage return) is prefixed with an apostrophe so Excel shows it as text.
 * Files are written while they are being sent (xlsx-stream.ts), so rows may also arrive in blocks that are read from the database meanwhile.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import Papa from "papaparse"
import { xlsxChunks } from "@/lib/xlsx-stream"

export type Column = { key: string; header: string; width?: number; numFmt?: string }
type Row = Record<string, unknown>
export type SheetSpec<Rows = Row[]> = { name: string; columns: Column[]; rows: Rows; title?: string; notes?: string[] }
/** A sheet whose rows may still have to be read, block by block. */
export type OpenSheet = SheetSpec<Row[] | AsyncIterable<Row[]>>

/** Rows written in one go. Small, so that other requests of the same server get their turn in between. */
const BLOCK = 500

export function safeCell(v: unknown): unknown {
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) return `'${v}`
  return v
}

function sheetName(n: string) {
  return n.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet"
}

async function* blocks(rows: OpenSheet["rows"]): AsyncGenerator<Row[]> {
  if (Array.isArray(rows)) for (let i = 0; i < rows.length; i += BLOCK) yield rows.slice(i, i + BLOCK)
  else for await (const page of rows) yield* blocks(page)
}

async function* values(sheet: OpenSheet): AsyncGenerator<unknown[][]> {
  for await (const block of blocks(sheet.rows)) yield block.map((r) => sheet.columns.map((c) => safeCell(r[c.key])))
}

const xlsx = (sheets: OpenSheet[]) =>
  xlsxChunks(
    sheets.map((s) => ({
      name: sheetName(s.name),
      title: s.title && (safeCell(s.title) as string),
      notes: s.notes?.map((n) => safeCell(n) as string),
      columns: s.columns,
      rows: values(s),
    })),
  )

async function* csv(sheet: OpenSheet): AsyncGenerator<Buffer> {
  yield Buffer.from("﻿" + Papa.unparse([sheet.columns.map((c) => c.header)]))
  for await (const block of values(sheet)) yield Buffer.from("\r\n" + Papa.unparse(block.map((r) => r.map((v) => v ?? ""))))
}

/** The whole workbook in memory, for small files and tests. */
export async function toXlsx(sheets: OpenSheet[]): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of xlsx(sheets)) chunks.push(chunk)
  return Buffer.concat(chunks)
}

export function toCsv(columns: Column[], rows: Row[]): string {
  const data = rows.map((r) => columns.map((c) => safeCell(r[c.key] ?? "")))
  return "﻿" + Papa.unparse({ fields: columns.map((c) => c.header), data })
}

/**
 * The file as a body that is made while it is sent. `onStop` hears why it stopped half way: the visitor then sees a failed download, never a
 * short file that looks complete.
 */
export function fileStream(sheets: OpenSheet[], type: "xlsx" | "csv", onStop: (error: unknown) => void): ReadableStream<Uint8Array> {
  // The rows are read long after the route has returned, from inside the compressor: keep the route's context (signed-in user, request).
  const inside = AsyncLocalStorage.snapshot()
  const own = sheets.map((sheet): OpenSheet => {
    if (Array.isArray(sheet.rows)) return sheet
    const pages = sheet.rows[Symbol.asyncIterator]()
    const next = () => inside(() => pages.next())
    return { ...sheet, rows: { [Symbol.asyncIterator]: () => ({ next, return: async () => ({ done: true, value: undefined }) }) } }
  })
  const chunks = type === "csv" ? csv(own[0]) : xlsx(own)
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await inside(() => chunks.next())
        if (done) controller.close()
        else controller.enqueue(value)
      } catch (error) {
        inside(() => onStop(error))
        controller.error(error)
      }
    },
    async cancel() {
      await inside(() => chunks.return(undefined))
    },
  })
}

export function fileResponse(body: Buffer | string | ReadableStream<Uint8Array>, filename: string, type: "xlsx" | "csv") {
  const ct = type === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8"
  const safe = filename.replace(/[^\w.\- ()]/g, "_")
  return new Response(Buffer.isBuffer(body) ? new Uint8Array(body) : body, {
    headers: {
      "content-type": ct,
      "content-disposition": `attachment; filename="${safe}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  })
}
