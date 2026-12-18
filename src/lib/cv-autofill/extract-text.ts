/**
 * Server-side text extraction from a CV file (in memory only – the file is never stored).
 *
 *  - The type is decided by the file's first bytes (signature), not its name: %PDF- for PDF, a ZIP holding
 *    word/document.xml for DOCX. Anything else is refused, including executables or images renamed to .pdf.
 *  - Old Word .doc files (OLE compound files) are refused with a clear message: there is no reliable, small parser for
 *    them, so staff are asked to save the CV as PDF or DOCX instead of getting half-read text.
 *  - DOCX is read with Node's own zlib (no dependency), with a hard cap on unpacked size against ZIP bombs.
 *  - PDF text comes from unpdf (pdf.js 5 serverless build; it never evaluates code from the file). Scanned (image-only) PDFs have no
 *    text: they get a clear "no readable text" message rather than an empty AI call.
 */
import "server-only"
import { inflateRawSync } from "node:zlib"

export class CvFileError extends Error {
  constructor(
    message: string,
    readonly status = 415,
  ) {
    super(message)
    this.name = "CvFileError"
  }
}

export type CvKind = "pdf" | "docx"

/** Text sent to the AI is capped: a CV's details are on its first pages, and free models have small context windows. */
export const CV_MAX_TEXT_CHARS = 15_000
/** Most pages read from a PDF. */
export const CV_MAX_PDF_PAGES = 10
/** Most bytes the DOCX parts we read may unpack to (an ordinary CV is well under 1 MB). */
export const DOCX_MAX_UNPACKED_BYTES = 20 * 1024 * 1024
/** Fewer non-space characters than this means there is no usable text (for example a scanned image). */
const MIN_TEXT_CHARS = 40

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const startsWith = (buf: Uint8Array, sig: number[]) => sig.every((b, i) => buf[i] === b)
const isZip = (buf: Uint8Array) => startsWith(buf, [0x50, 0x4b, 0x03, 0x04])
/** pdf.js accepts a %PDF- header within the first 1 KB (some generators put junk before it). */
const isPdf = (buf: Uint8Array) => Buffer.from(buf.subarray(0, 1024)).includes("%PDF-")

const CONVERT = "Open it in Word and choose File → Save As → PDF or Word Document (.docx), then try again."

export function detectCvKind(filename: string, buf: Uint8Array): CvKind {
  const ext = /\.([a-z0-9]+)$/i.exec(filename.trim())?.[1]?.toLowerCase()
  if (ext !== "pdf" && ext !== "doc" && ext !== "docx") throw new CvFileError("Only PDF, DOC or DOCX files can be used for auto-fill.")
  if (!buf.length) throw new CvFileError("The file is empty.", 400)
  if (startsWith(buf, OLE)) {
    throw new CvFileError(
      ext === "doc" ? `Old Word (.doc) files can't be read reliably. ${CONVERT}` : `This file is an old Word (.doc) file. ${CONVERT}`,
      422,
    )
  }
  // A .doc that is really a DOCX (or PDF) is read as what it is; anything not matching its signature is refused.
  if (isPdf(buf) && ext !== "docx") return "pdf"
  if (isZip(buf) && ext !== "pdf") return "docx"
  throw new CvFileError(
    ext === "pdf"
      ? "This file is named .pdf but is not a PDF. Please export the CV as a PDF again."
      : "This file is not a Word document. Please save the CV as PDF or DOCX and try again.",
  )
}

/** Tidy extracted text: one space between words, at most one blank line, capped length. */
export function normaliseCvText(raw: string, max = CV_MAX_TEXT_CHARS) {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max)
}

// ── DOCX ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

type ZipEntry = { name: string; method: number; flags: number; compressedSize: number; size: number; localOffset: number }

function zipEntries(buf: Buffer): ZipEntry[] {
  // End of central directory record (signature 0x06054b50), within the last 22 + 65,535 bytes.
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new CvFileError("This Word file is damaged and can't be read. Please save it again as PDF or DOCX.", 422)
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const entries: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new CvFileError("This Word file is damaged and can't be read.", 422)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    entries.push({
      flags: buf.readUInt16LE(p + 8),
      method: buf.readUInt16LE(p + 10),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      localOffset: buf.readUInt32LE(p + 42),
      name: buf.toString("utf8", p + 46, p + 46 + nameLen),
    })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

function readEntry(buf: Buffer, e: ZipEntry, budget: number): Buffer {
  if (e.flags & 0x1) throw new CvFileError("This Word file is password-protected. Remove the password or save it as PDF.", 422)
  if (e.compressedSize === 0xffffffff || e.size === 0xffffffff) throw new CvFileError("This Word file is too large to read.", 413)
  const p = e.localOffset
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw new CvFileError("This Word file is damaged and can't be read.", 422)
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28)
  const data = buf.subarray(start, start + e.compressedSize)
  if (e.method === 0) return data
  if (e.method !== 8) throw new CvFileError("This Word file uses an unsupported format. Please save it as PDF or DOCX.", 422)
  try {
    // maxOutputLength stops a "zip bomb" whatever its header claims.
    return inflateRawSync(data, { maxOutputLength: budget })
  } catch (err) {
    if ((err as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw new CvFileError("This Word file is too large to read.", 413)
    throw new CvFileError("This Word file is damaged and can't be read.", 422)
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

/** WordprocessingML → plain text: paragraphs, line breaks and tabs kept; everything else (tags, fields) dropped. */
export function wordXmlToText(xml: string) {
  return xml
    .replace(/<w:tab\/>|<w:tab [^>]*\/>/g, "\t")
    .replace(/<w:br\/>|<w:br [^>]*\/>|<w:cr\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:instrText[^>]*>[\s\S]*?<\/w:instrText>/g, "") // field codes such as HYPERLINK "mailto:…"
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
      if (code[0] === "#") {
        const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
        return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " "
      }
      return ENTITIES[code.toLowerCase()] ?? m
    })
}

/** Text of a DOCX: headers first (contact details often sit there), then the body, then footers. */
export function readDocxText(bytes: Uint8Array) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const entries = zipEntries(buf)
  if (!entries.some((e) => e.name === "word/document.xml"))
    throw new CvFileError("This file is not a Word document. Please save the CV as PDF or DOCX and try again.")
  const order = (name: string) => (/^word\/header\d*\.xml$/.test(name) ? 0 : name === "word/document.xml" ? 1 : /^word\/footer\d*\.xml$/.test(name) ? 2 : -1)
  let budget = DOCX_MAX_UNPACKED_BYTES
  const parts: string[] = []
  for (const e of entries.filter((x) => order(x.name) >= 0).sort((a, b) => order(a.name) - order(b.name))) {
    if (budget <= 0) throw new CvFileError("This Word file is too large to read.", 413)
    const xml = readEntry(buf, e, budget)
    budget -= xml.length
    parts.push(wordXmlToText(xml.toString("utf8")))
  }
  return parts.join("\n")
}

// ── PDF ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function readPdfText(bytes: Uint8Array) {
  const { getDocumentProxy, extractText } = await import("unpdf")
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>
  try {
    // A copy: pdf.js transfers (detaches) the buffer it is given.
    pdf = await getDocumentProxy(new Uint8Array(bytes), { disableFontFace: true, stopAtErrors: false })
  } catch (e) {
    if ((e as { name?: string })?.name === "PasswordException")
      throw new CvFileError("This PDF is password-protected. Remove the password, or fill in the details by hand.", 422)
    throw new CvFileError("This PDF is damaged and can't be read. Please export it again, or fill in the details by hand.", 422)
  }
  try {
    const pages = Array.from({ length: Math.min(pdf.numPages, CV_MAX_PDF_PAGES) }, (_, i) => i + 1)
    const { text } = await extractText(pdf, { pages, mergePages: true })
    return text
  } finally {
    await pdf.loadingTask.destroy().catch(() => {})
  }
}

/** Read the CV's text, or throw a CvFileError with a message staff can act on. */
export async function extractCvText(kind: CvKind, bytes: Uint8Array) {
  const text = normaliseCvText(kind === "pdf" ? await readPdfText(bytes) : readDocxText(bytes))
  if (text.replace(/\s/g, "").length < MIN_TEXT_CHARS) {
    throw new CvFileError(
      kind === "pdf"
        ? "No readable text was found in this PDF – it may be a scanned image. Fill in the details by hand, or use a PDF or DOCX with selectable text."
        : "No readable text was found in this Word file. Fill in the details by hand.",
      422,
    )
  }
  return text
}
