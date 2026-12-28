/**
 * Server-side text extraction from a dropped PDF or Word file (in memory only – the file is never stored).
 *
 *  - The type is decided by the file's first bytes (signature), not its name: %PDF- for PDF, a ZIP holding
 *    word/document.xml for DOCX. Anything else is refused, including executables or images renamed to .pdf.
 *  - Old Word .doc files (OLE compound files) are refused with a clear message: there is no reliable, small parser for
 *    them, so staff are asked to save the file as PDF or DOCX instead of getting half-read text.
 *  - DOCX text comes from mammoth. Its ZIP is size-checked first (central directory, no unpacking): a "zip bomb" is
 *    refused before mammoth unzips anything.
 *  - PDF text comes from unpdf (pdf.js 5 serverless build; it never evaluates code from the file). Scanned (image-only) PDFs have no
 *    text: they are reported as a scan, and the browser reads their first pages as pictures (read-picture.ts).
 */
import "server-only"
import { inflateRawSync } from "node:zlib"
import { checkXlsxUnpackedSize, FileRejectedError } from "@/lib/imports/parse"
import { plainDigits } from "@/lib/phone"
import { MAX_TEXT } from "./sections"

export class DropFileError extends Error {
  constructor(
    message: string,
    readonly status = 415,
  ) {
    super(message)
    this.name = "DropFileError"
  }
}

export type DocumentKind = "pdf" | "docx"

/** Most pages read from a PDF. */
export const MAX_PDF_PAGES = 10
/** Most bytes a DOCX may unpack to in total (an ordinary document is well under 1 MB). */
export const DOCX_MAX_UNPACKED_BYTES = 20 * 1024 * 1024
/** A PDF that takes longer than this is given up on. */
const PDF_TIMEOUT_MS = 12_000
/** Fewer non-space characters than this means there is no usable text (for example a scanned image). */
const MIN_TEXT_CHARS = 40

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const startsWith = (buf: Uint8Array, sig: number[]) => sig.every((b, i) => buf[i] === b)
const isZip = (buf: Uint8Array) => startsWith(buf, [0x50, 0x4b, 0x03, 0x04])
/** pdf.js accepts a %PDF- header within the first 1 KB (some generators put junk before it). */
const isPdf = (buf: Uint8Array) => Buffer.from(buf.subarray(0, 1024)).includes("%PDF-")

const CONVERT = "Open it in Word and choose File → Save As → PDF or Word Document (.docx), then try again."

export function detectDocument(filename: string, buf: Uint8Array): DocumentKind {
  const ext = /\.([a-z0-9]+)$/i.exec(filename.trim())?.[1]?.toLowerCase()
  if (ext !== "pdf" && ext !== "doc" && ext !== "docx") throw new DropFileError("Only PDF or Word (.docx) files can be read here.")
  if (!buf.length) throw new DropFileError("The file is empty.", 400)
  if (startsWith(buf, OLE)) {
    throw new DropFileError(
      ext === "doc" ? `Old Word (.doc) files can't be read reliably. ${CONVERT}` : `This file is an old Word (.doc) file. ${CONVERT}`,
      422,
    )
  }
  // A .doc that is really a DOCX (or PDF) is read as what it is; anything not matching its signature is refused.
  if (isPdf(buf) && ext !== "docx") return "pdf"
  if (isZip(buf) && ext !== "pdf") return "docx"
  throw new DropFileError(
    ext === "pdf"
      ? "This file is named .pdf but is not a PDF. Please export it as a PDF again."
      : "This file is not a Word document. Please save it as PDF or DOCX and try again.",
  )
}

/** Tidy extracted text: one space between words, at most one blank line, capped length. */
export function normaliseText(raw: string, max = MAX_TEXT) {
  return plainDigits(raw)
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

/**
 * Text of the page headers or footers (word/header*.xml, word/footer*.xml), where many CV templates and letterheads put the contact line;
 * mammoth reads only the body. Called after the size check, so the archive is known to be small.
 */
function docxMarginText(bytes: Uint8Array, part: "header" | "footer") {
  const buf = Buffer.from(bytes)
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) return ""
  const out: string[] = []
  let at = buf.readUInt32LE(end + 16)
  for (let n = buf.readUInt16LE(end + 10); n > 0 && buf.readUInt32LE(at) === 0x02014b50; n--) {
    const method = buf.readUInt16LE(at + 10)
    const size = buf.readUInt32LE(at + 20)
    const nameLength = buf.readUInt16LE(at + 28)
    const local = buf.readUInt32LE(at + 42)
    const name = buf.toString("utf8", at + 46, at + 46 + nameLength)
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
    if (!new RegExp(`^word/${part}\\d*\\.xml$`).test(name) || (method !== 0 && method !== 8)) continue
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    const xml = (method === 8 ? inflateRawSync(data, { maxOutputLength: 1024 * 1024 }) : data).toString("utf8")
    for (const paragraph of xml.split("</w:p>")) {
      const text = [...paragraph.matchAll(/<w:t(?:\s[^<>]*)?>([^<]*)<\/w:t>/g)]
        .map((m) => m[1])
        .join("")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&")
        .trim()
      if (text && !out.includes(text)) out.push(text)
    }
  }
  return out.join("\n")
}

/** Body text of a DOCX (mammoth). The ZIP's declared unpacked size is checked first, with the import parser's guard. */
export async function readDocxText(bytes: Uint8Array) {
  try {
    checkXlsxUnpackedSize(bytes, DOCX_MAX_UNPACKED_BYTES)
  } catch (e) {
    if (e instanceof FileRejectedError && /too large/.test(e.message)) throw new DropFileError("This Word file is too large to read.", 413)
    throw new DropFileError("This Word file is damaged and can't be read. Please save it again as PDF or DOCX.", 422)
  }
  const mammoth = (await import("mammoth")).default
  try {
    const body = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value
    let header = ""
    let footer = ""
    try {
      header = docxMarginText(bytes, "header")
      footer = docxMarginText(bytes, "footer")
    } catch {
      // An unreadable header or footer never stops the body from being read.
    }
    return [header, body, footer].filter(Boolean).join("\n\n")
  } catch {
    throw new DropFileError("This file is not a readable Word document. Please save it as PDF or DOCX and try again.", 422)
  }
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
      throw new DropFileError("This PDF is password-protected. Remove the password, or fill in the details by hand.", 422)
    throw new DropFileError("This PDF is damaged and can't be read. Please export it again, or fill in the details by hand.", 422)
  }
  try {
    const pages = Array.from({ length: Math.min(pdf.numPages, MAX_PDF_PAGES) }, (_, i) => i + 1)
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      const error = new DropFileError("This PDF takes too long to read. Fill in the details by hand.", 422)
      timer = setTimeout(() => reject(error), PDF_TIMEOUT_MS)
    })
    const { text } = await Promise.race([extractText(pdf, { pages, mergePages: true }), late]).finally(() => clearTimeout(timer))
    return text
  } finally {
    await pdf.loadingTask.destroy().catch(() => {})
  }
}

/** A PDF without text in it: its pages are pictures. */
export class ScannedPdfError extends DropFileError {
  constructor() {
    super("No readable text was found in this PDF – it may be a scanned image.", 422)
  }
}

/** The document's text. Throws a DropFileError with a message staff can act on. */
export async function readDocument(kind: DocumentKind, bytes: Uint8Array) {
  const text = normaliseText(kind === "pdf" ? await readPdfText(bytes) : await readDocxText(bytes))
  if (text.replace(/\s/g, "").length < MIN_TEXT_CHARS) {
    if (kind === "pdf") throw new ScannedPdfError()
    throw new DropFileError("No readable text was found in this Word file. Fill in the details by hand.", 422)
  }
  return text
}
