/**
 * POST /api/drop-to-fill/read?section=… (multipart form: "file"): the text of a PDF or Word file, or the rows of an Excel or CSV file.
 *
 * Same permission and module as saving the form, a limit per user, a size cap while the body is read, and the type decided by the
 * file's first bytes. No AI here. Nothing is stored or logged: not the file, not its text. Pictures never come to the server; a scanned
 * PDF is answered with `{ scan: true }` and the browser reads it itself.
 */
import { apiError, safeErrorFacts } from "@/lib/api"
import { dbRateLimit, rateLimit } from "@/lib/assistant/rate-limit"
import { requireSection } from "@/lib/drop-to-fill/access"
import { detectDocument, DropFileError, readDocument, ScannedPdfError } from "@/lib/drop-to-fill/read-file"
import {
  COULD_NOT_READ,
  kindOfFile,
  MAX_FILE_BYTES,
  MAX_SHEET_ROWS,
  section,
  SECTION_IDS,
  type ReadAnswer,
} from "@/lib/drop-to-fill/sections"
import { importableTypes } from "@/lib/imports/access"
import { isInstructionsSheet } from "@/lib/imports/fields"
import { FileRejectedError, parseFile } from "@/lib/imports/parse"
import { can } from "@/lib/permissions"

export const maxDuration = 30

/** Multipart overhead (boundaries, headers) allowed on top of the file itself. */
const FORM_OVERHEAD = 16 * 1024
const TOO_LARGE = `The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB. Please use a smaller file, or fill in the details by hand.`

const json = (status: number, error: string, headers: Record<string, string> = {}) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store", ...headers } })
const answer = (data: ReadAnswer) => Response.json(data, { headers: { "Cache-Control": "no-store" } })

/** Read the body, stopping as soon as it passes the cap (a missing or false Content-Length cannot get round it). */
async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array()
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return new Uint8Array(Buffer.concat(chunks))
}

export async function POST(req: Request) {
  // The section comes in the address: who may read is settled before the file is taken in.
  const id = SECTION_IDS.find((x) => x === new URL(req.url).searchParams.get("section"))
  if (!id) return json(400, "Bad request.")
  let user
  try {
    user = await requireSection(id)
  } catch (e) {
    return apiError(e)
  }

  const key = `drop-read:${user.id}`
  let limited = rateLimit(key, 10, 60_000)
  if (limited.ok) {
    try {
      limited = await dbRateLimit(key, 60, 60 * 60_000)
    } catch {
      console.warn("[drop-to-fill] shared rate-limit store unavailable; per-instance limit applied")
    }
  }
  if (!limited.ok)
    return json(429, `Too many files read in a short time. Please wait ${limited.retryAfter} seconds and try again.`, {
      "Retry-After": String(limited.retryAfter),
    })

  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + FORM_OVERHEAD) return json(413, TOO_LARGE)
  let file: File
  try {
    const body = await readCapped(req, MAX_FILE_BYTES + FORM_OVERHEAD)
    if (!body) return json(413, TOO_LARGE)
    const form = await new Response(body as BodyInit, { headers: { "Content-Type": req.headers.get("content-type") ?? "" } }).formData()
    const value = form.get("file")
    if (!(value instanceof File)) return json(400, "Choose a file first.")
    file = value
  } catch {
    return json(400, "The file could not be uploaded. Please choose it again.")
  }
  if (file.size > MAX_FILE_BYTES) return json(413, TOO_LARGE)
  const kind = kindOfFile(file)
  if (!kind || kind === "image" || !section(id).files.includes(kind)) return json(415, "This type of file can't be used here.")

  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (kind !== "sheet") return answer({ text: await readDocument(detectDocument(file.name, bytes), bytes) })
    const { sheets } = await parseFile(file.name, bytes, 5000)
    const sheet = sheets.find((s) => s.rows.length && !isInstructionsSheet(s.name))
    if (!sheet) return json(422, "This file is empty.")
    const rule = section(id).sheet
    const bulk = !!rule?.bulk && can(user.role, "imports:manage") && (await importableTypes(user)).includes(rule.type)
    return answer({
      sheet: { headers: sheet.headers, rows: sheet.rows.slice(0, MAX_SHEET_ROWS).map((r) => r.values), total: sheet.rows.length, bulk },
    })
  } catch (e) {
    if (e instanceof ScannedPdfError) return answer({ scan: true })
    if (e instanceof DropFileError) return json(e.status, e.message)
    if (e instanceof FileRejectedError) return json(415, e.message)
    console.warn("[drop-to-fill] reading a file failed", safeErrorFacts(e))
    return json(422, COULD_NOT_READ)
  }
}
