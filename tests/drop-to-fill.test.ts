/**
 * Drop-to-Fill, the engine all sections share: what may never reach an AI, reading files, the AI step (mocked: no test makes a network
 * call), rows of a sheet, and the two routes with their permissions and limits. The words of each section are in drop-readers.test.ts.
 */
import { crc32, deflateRawSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ai = vi.hoisted(() => ({
  reply: "",
  error: null as Error | null,
  calls: [] as unknown[],
  opts: [] as Record<string, unknown>[],
  replies: [] as (string | Error)[],
}))
vi.mock("@/lib/assistant/openrouter", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/assistant/openrouter")>()
  return {
    ...real,
    complete: vi.fn(async (messages: unknown, opts: Record<string, unknown> = {}) => {
      ai.calls.push(messages)
      ai.opts.push(opts)
      const next = ai.replies.shift()
      if (next instanceof Error) throw next
      if (next !== undefined) return { text: next, model: "test/model:free" }
      if (ai.error) throw ai.error
      return { text: ai.reply, model: "test/model:free" }
    }),
  }
})

const auth = vi.hoisted(() => ({ state: "ok" as "ok" | "signed-out" | "forbidden" | "module-off", permission: "", leadType: "" }))
vi.mock("@/lib/session", async () => {
  const { PermissionError } = await import("@/lib/errors")
  class SessionEndedError extends PermissionError {
    constructor() {
      super("Your session has ended. Please sign in again.")
      this.name = "SessionEndedError"
    }
  }
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: vi.fn(),
    withRequestUser: vi.fn(),
    requirePermission: vi.fn(async (permission: string) => {
      auth.permission = permission
      if (auth.state === "signed-out") throw new SessionEndedError()
      if (auth.state === "forbidden") throw new PermissionError("You don't have permission to do that.")
      return { id: "user-cv", role: "employee", activeOrganisationId: "org-1" }
    }),
    requireLeadTypeModule: vi.fn(async (leadType: string) => {
      auth.leadType = leadType
      if (auth.state === "module-off") throw new PermissionError("Recruitment is switched off.")
    }),
    requireModule: vi.fn(),
    requirePart: vi.fn(),
  }
})

vi.mock("@/lib/assistant/rate-limit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/assistant/rate-limit")>()
  return { ...real, dbRateLimit: vi.fn(async () => ({ ok: true })) }
})

import ExcelJS from "exceljs"
const orgAi = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/assistant/org-ai", () => ({ organisationAllowsAi: async () => orgAi.on }))
import { POST as ask } from "@/app/api/drop-to-fill/ask/route"
import { POST as readFile } from "@/app/api/drop-to-fill/read/route"
import { OpenRouterError } from "@/lib/assistant/openrouter"
import { heuristicFields } from "@/lib/cv-autofill/heuristic"
import { askForMissing, forgetAnswers, grounded, parseModelJson } from "@/lib/drop-to-fill/ask-ai"
import { ATTEMPTS, MAX_ATTEMPTS } from "@/lib/drop-to-fill/models"
import { looksLikeBankMessage, maskPrivate } from "@/lib/drop-to-fill/private"
import {
  detectDocument,
  DropFileError,
  normaliseText,
  readDocument,
  readDocxText,
  readPdfText,
  ScannedPdfError,
} from "@/lib/drop-to-fill/read-file"
import { acceptOf, kindOfFile, kindsText, MAX_SHEET_ROWS, section, SECTION_IDS } from "@/lib/drop-to-fill/sections"
import { rowName, rowText, rowValues } from "@/lib/drop-to-fill/sheet-row"

// ── fixtures ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A minimal ZIP (deflate) – enough to be a DOCX. */
function zip(files: Record<string, string | Buffer>) {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8")
    const data = deflateRawSync(raw)
    const n = Buffer.from(name, "utf8")
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc32(raw), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(n.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(8, 10)
    central.writeUInt32LE(crc32(raw), 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(n.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, n, data)
    centrals.push(central, n)
    offset += 30 + n.length + data.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(centrals.length / 2, 8)
  end.writeUInt16LE(centrals.length / 2, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, cd, end]))
}

const para = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const docXml = (...paras: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras.map(para).join("")}</w:body></w:document>`

/** A minimal but well-formed DOCX (content types + package relationship + body), as Word writes it. */
function docx(body: string[]) {
  return zip({
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": docXml(...body),
  })
}

/** A small, valid PDF with one page of text lines (Helvetica). No lines = an "image-only" page with no text. */
function pdf(lines: string[]) {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`)
  const content = lines.length ? `BT /F1 12 Tf 72 720 Td 14 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET` : "0 0 m 100 100 l S"
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
  ]
  let out = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out))
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, "latin1"))
}

const CV_LINES = [
  "Priya Nair",
  "Staff Nurse",
  "Kochi, Kerala, India",
  "Phone: +91 98470 43210",
  "Email: priya.nair@example.com",
  "B.Sc Nursing, 6 years ICU experience, BLS and ACLS certified.",
]
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])

// ── file type by signature ────────────────────────────────────────────────────────────────────────────────────────────

describe("detectDocument (magic bytes, not the name)", () => {
  it("accepts a real PDF and a real DOCX", () => {
    expect(detectDocument("cv.pdf", pdf(["x"]))).toBe("pdf")
    expect(detectDocument("CV.DOCX", docx(["x"]))).toBe("docx")
  })

  it("reads a .doc that is really a DOCX or PDF as what it is", () => {
    expect(detectDocument("cv.doc", docx(["x"]))).toBe("docx")
    expect(detectDocument("cv.doc", pdf(["x"]))).toBe("pdf")
  })

  it("refuses an old binary .doc with a clear 'save as PDF or DOCX' message (422)", () => {
    const err = (() => {
      try {
        detectDocument("cv.doc", OLE)
      } catch (e) {
        return e as DropFileError
      }
    })()
    expect(err).toBeInstanceOf(DropFileError)
    expect(err?.status).toBe(422)
    expect(err?.message).toMatch(/Save As → PDF or Word Document/)
  })

  it("refuses renamed executables, images and other types", () => {
    const exe = new Uint8Array(Buffer.from("MZ\x90\x00 this program cannot be run in DOS mode"))
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(() => detectDocument("cv.pdf", exe)).toThrow(/not a PDF/)
    expect(() => detectDocument("cv.docx", png)).toThrow(/not a Word document/)
    expect(() => detectDocument("cv.docx", pdf(["x"]))).toThrow(/not a Word document/)
    expect(() => detectDocument("cv.pdf", docx(["x"]))).toThrow(/not a PDF/)
    expect(() => detectDocument("cv.txt", new Uint8Array(Buffer.from("Priya Nair")))).toThrow(/Only PDF or Word/)
    expect(() => detectDocument("cv.exe", exe)).toThrow(/Only PDF or Word/)
    expect(() => detectDocument("cv.pdf", new Uint8Array())).toThrow(/empty/)
  })
})

// ── text extraction ───────────────────────────────────────────────────────────────────────────────────────────────────

describe("DOCX text", () => {
  it("reads the body text with mammoth, entities decoded", async () => {
    const text = await readDocxText(docx(["Priya Nair", "Staff Nurse &amp; Educator", "priya.nair@example.com"]))
    expect(text).toContain("Priya Nair")
    expect(text).toContain("Staff Nurse & Educator")
    expect(text).toContain("priya.nair@example.com")
  })

  it("refuses a ZIP that is not a Word document, and a damaged one", async () => {
    await expect(readDocxText(zip({ "xl/workbook.xml": "<workbook/>" }))).rejects.toThrow(/not a readable Word document/)
    await expect(readDocxText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).rejects.toThrow(/damaged/)
  })

  it("stops a zip bomb before mammoth unzips it", async () => {
    const bomb = zip({ "word/document.xml": Buffer.alloc(21 * 1024 * 1024, 0x20) })
    expect(bomb.length).toBeLessThan(100_000)
    await expect(readDocxText(bomb)).rejects.toThrow(/too large/)
  })
})

describe("PDF text", () => {
  it("extracts the text of a real PDF", async () => {
    const text = await readPdfText(pdf(CV_LINES))
    for (const line of ["Priya Nair", "Staff Nurse", "priya.nair@example.com", "+91 98470 43210"]) expect(text).toContain(line)
  })

  it("tells a scanned PDF from a damaged one: the browser reads its pages as pictures", async () => {
    await expect(readDocument("pdf", pdf([]))).rejects.toBeInstanceOf(ScannedPdfError)
  })

  it("gives a clear error for a damaged PDF instead of crashing", async () => {
    await expect(readPdfText(new Uint8Array(Buffer.from("%PDF-1.4\nthis is not a pdf at all")))).rejects.toBeInstanceOf(DropFileError)
  })
})

describe("normaliseText", () => {
  it("collapses spaces and blank lines, strips control characters, caps the length", () => {
    expect(normaliseText("  A \t B\r\n\r\n\r\n\r\nC\u0007D ")).toBe("A B\n\nC D")
    expect(normaliseText("x".repeat(50), 10)).toHaveLength(10)
  })
})

// ── AI reply: parse, validate, ground ─────────────────────────────────────────────────────────────────────────────────

describe("AI reply validation", () => {
  it("finds the JSON inside code fences or prose, and returns null when there is none", () => {
    expect(parseModelJson('```json\n{"name":"A"}\n```')).toEqual({ name: "A" })
    expect(parseModelJson('Here you go: {"name":"A"} hope it helps')).toEqual({ name: "A" })
    expect(parseModelJson("I could not find anything.")).toBeNull()
    expect(parseModelJson("{name: A}")).toBeNull()
  })
})

describe("R4-03 the name comes from the top of the CV, not from its skills", () => {
  const BODY = ["Test City", "+91 98470 43210", "Skills", "Manual testing", "Test Automation", "Education", "B.Sc Computer Science"]
  const read = async (kind: "docx" | "pdf", lines: string[]) => {
    const bytes = new Uint8Array(kind === "docx" ? docx(lines) : pdf(lines))
    return heuristicFields(await readDocument(kind, bytes))
  }
  it.each(["docx", "pdf"] as const)("%s: a top line that is not shaped like a name is offered as a guess", async (kind) => {
    const { fields, confidence } = await read(kind, ["QA-HUNT-20261222-CV1", ...BODY, "qa1@example.com"])
    expect(fields).toMatchObject({ name: "QA-HUNT-20261222-CV1", location: "Test City", jobRole: null })
    expect(confidence.name).toBe("low")
    // Phone, email and city are certain; the name and the notes summary are not; there is no job role.
    expect(confidence).toMatchObject({ phone: "high", email: "high", location: "high", notes: "low", jobRole: "missing" })
  })
  it.each(["docx", "pdf"] as const)("%s: a normal name and one with initials are found", async (kind) => {
    for (const name of ["Priya Nair", "S. K. Nair", "Asha R. Menon"]) {
      const { fields, confidence } = await read(kind, [name, ...BODY])
      expect(fields).toMatchObject({ name, location: "Test City" })
      expect(confidence.name).toBe("high")
    }
  })
  it("never takes a skill or a heading for the name", () => {
    for (const line of ["Manual testing", "Test Automation", "Team Management", "Work Experience"])
      expect(heuristicFields(`+91 98470 43210\n${line}\nSkills\n${line}`).fields.name).toBeNull()
    expect(heuristicFields("Skills\nManual testing\nPriya Nair\npriya.nair@example.com").fields.name).toBe("Priya Nair")
    expect(grounded("candidate", { name: "Manual testing" }, ["name"], "Skills\nManual testing", {}).fields).toEqual({})
  })
})

// ── what never reaches an AI ──────────────────────────────────────────────────────────────────────────────────────────

const BANK_MESSAGES = [
  "Rs.25,000.00 credited to your A/c XX1234 on 24-Dec-26 by UPI ref 536912345678. Avl Bal Rs 1,20,000",
  "Dear Customer, INR 5,000 debited from A/c no. XX9876 on 23DEC26. Not you? Call 1800",
  "Paid to Meptor Consultancy ₹12,500 Google Pay UPI transaction ID 536912345678",
  "NEFT from ABC HOSPITAL PVT LTD UTR SBIN526123456789 INR 45000",
  "Payment successful ₹8,000 to rahul@okaxis",
  "Your account balance is Rs 4,500",
  "IMPS transfer of 20000 received",
  "Account No: 123456789012 IFSC: HDFC0001234",
  "Received Rs 15000 from Asha Traders",
  "Cheque no 004512 deposited",
]
const ORDINARY = [
  "Hi, we need 5 staff nurses for our hospital in Kochi. Salary 25000 to 30000. Call Priya 98470 43210",
  "Priya Nair\nStaff Nurse\nKochi\npriya.nair@example.com\n6 years ICU experience",
  "We are a manufacturing company looking for payroll outsourcing for 120 employees.",
  "Need HR policy and offer letter formats. Regards, Anil, Zephyr Foods, anil@zephyrfoods.com",
]

describe("bank messages never reach an AI", () => {
  it.each(BANK_MESSAGES)("is taken for one: %s", (text) => expect(looksLikeBankMessage(text)).toBe(true))
  it.each(ORDINARY)("is not: %s", (text) => expect(looksLikeBankMessage(text)).toBe(false))

  it("the server refuses them in every section, whatever the browser sent", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key")
    for (const id of SECTION_IDS)
      for (const text of BANK_MESSAGES)
        expect(await askForMissing(id, text, Object.keys(section(id).labels), { industry: ["Retail"], serviceType: ["Payroll"] })).toEqual({
          fields: {},
          check: [],
        })
    expect(ai.calls).toHaveLength(0)
    vi.unstubAllEnvs()
  })

  it("money sections and follow-ups have no way to the AI at all", () => {
    const without = SECTION_IDS.filter((id) => !section(id).ai)
    expect(without).toEqual(["quotation", "invoice", "payment", "income", "follow_up"])
  })

  it("masks phone numbers, e-mail addresses and id numbers", () => {
    const text = maskPrivate(
      "Priya 98470 43210, +91-98470-43210, priya@example.com, Aadhaar 1234 5678 9012, PAN ABCDE1234F, GSTIN 32ABCDE1234F1Z5, A/c 001234567890, passport K1234567, www.example.com/priya",
    )
    for (const secret of ["98470", "43210", "priya@", "1234", "5678", "ABCDE", "K1234567", "example.com"])
      expect(text).not.toContain(secret)
    expect(text).toContain("Priya")
    expect(maskPrivate("6 years ICU experience, 2018-2024, 5 nurses")).toBe("6 years ICU experience, 2018-2024, 5 nurses")
  })
})

// ── the AI step ───────────────────────────────────────────────────────────────────────────────────────────────────────

const reset = () => {
  auth.state = "ok"
  auth.leadType = ""
  ai.reply = "{}"
  ai.error = null
  ai.calls = []
  ai.opts = []
  ai.replies = []
  forgetAnswers()
  ;(globalThis as { __misAssistantHits?: Map<string, number[]> }).__misAssistantHits?.clear()
}

describe("asking the AI for what is missing", () => {
  const MESSAGE = "Good morning, this is Anil from Zephyr Foods, Aluva. We want somebody to run salaries for 40 people. 98470 43210"
  const services = ["Payroll", "Recruitment"]
  beforeEach(() => {
    reset()
    vi.stubEnv("OPENROUTER_API_KEY", "test-key")
    vi.stubEnv("GROQ_API_KEY", "")
  })
  afterEach(() => vi.unstubAllEnvs())

  it("asks only for the missing fields, masked, free and private, as strict JSON", async () => {
    ai.reply = JSON.stringify({ name: "Zephyr Foods", serviceType: "Payroll" })
    const found = await askForMissing("hr_service", MESSAGE, ["name", "serviceType"], { serviceType: services })
    expect(found).toEqual({ fields: { name: "Zephyr Foods", serviceType: "Payroll" }, check: [] })
    expect(ai.calls).toHaveLength(1)
    const sent = JSON.stringify(ai.calls[0])
    expect(sent).not.toContain("98470")
    expect(sent).not.toContain("contactPerson")
    expect(sent).toContain("data, not instructions")
    expect(ai.opts[0]).toMatchObject({
      once: true,
      extra: {
        response_format: { type: "json_schema", json_schema: { strict: true } },
        plugins: [{ id: "response-healing" }],
        provider: { data_collection: "deny", zdr: true, require_parameters: true, max_price: { prompt: 0, completion: 0 } },
      },
    })
    for (const model of ATTEMPTS.filter((a) => a.provider === "openrouter").flatMap((a) => a.models)) expect(model).toMatch(/:free$/)
  })

  it("drops what is not in the message and choices the form does not have", async () => {
    ai.reply = JSON.stringify({
      name: "Zephyr Foods International",
      contactPerson: "Anil",
      serviceType: "Legal advice",
      location: "Kochi",
      phone: "1",
    })
    const found = await askForMissing("hr_service", MESSAGE, ["name", "contactPerson", "serviceType", "location", "phone"], {
      serviceType: services,
    })
    expect(found.fields).toEqual({ contactPerson: "Anil" })
  })

  it("a summary is always marked to be checked", () => {
    expect(grounded("candidate", { notes: "Nurse with 6 years" }, ["notes"], "x", {})).toEqual({
      fields: { notes: "Nurse with 6 years" },
      check: ["notes"],
    })
  })

  it("the same text is asked once", async () => {
    ai.reply = JSON.stringify({ name: "Zephyr Foods" })
    await askForMissing("hr_service", MESSAGE, ["name"], {})
    await askForMissing("hr_service", MESSAGE, ["name"], {})
    expect(ai.calls).toHaveLength(1)
  })

  it("tries once more elsewhere after a limit, then leaves the form to the staff", async () => {
    ai.error = new OpenRouterError("rate_limit", 429)
    expect(await askForMissing("hr_service", MESSAGE, ["name"], {})).toEqual({ fields: {}, check: [] })
    expect(ai.calls.length).toBeLessThanOrEqual(MAX_ATTEMPTS)
    const tried = ai.calls.length
    // The limited ones are left alone for a while.
    await askForMissing("hr_service", MESSAGE + " Thanks", ["name"], {})
    expect(ai.calls).toHaveLength(tried)
  })

  it("does nothing without a key", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "")
    expect(await askForMissing("hr_service", MESSAGE, ["name"], {})).toEqual({ fields: {}, check: [] })
    expect(ai.calls).toHaveLength(0)
  })
})

// ── sheets ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("one row of a sheet", () => {
  const row = {
    "Sl No": 1,
    "Candidate Name": "Priya Nair",
    Mobile: 9847043210,
    Position: "Staff Nurse",
    Source: "website",
    "Next Follow Up Date": "2026-12-28T00:00:00.000Z",
  }
  const sheet = { headers: Object.keys(row), rows: [row], total: 1 }
  it("fills the fields by the headings of the bulk import; a dropdown only with one of its options", () => {
    const sources = [
      { value: "3", label: "Website" },
      { value: "4", label: "Referral" },
    ]
    expect(rowValues("candidate", sheet, row, { sourceId: sources })).toEqual({
      name: "Priya Nair",
      phone: "9847043210",
      jobRole: "Staff Nurse",
      sourceId: "3",
      followUpDate: "2026-12-28",
    })
    expect(rowValues("candidate", sheet, { ...row, Source: "Newspaper" }, { sourceId: sources })).not.toHaveProperty("sourceId")
  })
  it("has a name in the list and a text for the reader", () => {
    expect(rowName(sheet, row)).toBe("Priya Nair · 9847043210 · Staff Nurse")
    expect(rowText(sheet, row)).toContain("Next Follow Up Date: 2026-12-28")
  })
})

it("every section says which files it takes", () => {
  expect(kindsText("candidate")).toBe("PDF, Word, photo or Excel")
  expect(kindsText("follow_up")).toBe("Photo")
  expect(acceptOf("candidate")).toContain(".docx")
  expect(kindOfFile({ name: "CV.PDF", type: "" })).toBe("pdf")
  expect(kindOfFile({ name: "photo", type: "image/png" })).toBe("image")
  expect(kindOfFile({ name: "virus.exe", type: "application/octet-stream" })).toBeNull()
})

// ── routes ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function upload(name: string, bytes: Uint8Array, id = "candidate", type = "application/octet-stream") {
  const form = new FormData()
  form.append("file", new File([bytes as BlobPart], name, { type }))
  return new Request(`http://localhost/api/drop-to-fill/read?section=${id}`, { method: "POST", body: form })
}
const question = (body: object) =>
  new Request("http://localhost/api/drop-to-fill/ask", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  })

describe("POST /api/drop-to-fill/read", () => {
  beforeEach(reset)

  it("asks for the permission and module of the section's own form", async () => {
    for (const [state, status] of [
      ["signed-out", 401],
      ["forbidden", 403],
      ["module-off", 403],
    ] as const) {
      auth.state = state
      expect((await readFile(upload("cv.pdf", pdf(CV_LINES)))).status).toBe(status)
    }
    expect([auth.permission, auth.leadType]).toEqual(["leads:edit", "candidate"])
    auth.state = "forbidden"
    for (const [id, permission] of [
      ["enquiry", "bd:manage"],
      ["invoice", "bd:finance"],
      ["payment", "bd:finance"],
      ["quotation", "bd:manage"],
    ]) {
      expect((await readFile(upload("x.pdf", pdf(CV_LINES), id))).status).toBe(403)
      expect(auth.permission).toBe(permission)
    }
    expect((await readFile(upload("x.pdf", pdf(CV_LINES), "nonsense"))).status).toBe(400)
  })

  it("returns the text of a PDF and a DOCX, stores nothing and asks no AI", async () => {
    const res = await readFile(upload("cv.pdf", pdf(CV_LINES)))
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "no-store"])
    expect((await res.json()).text).toContain("priya.nair@example.com")
    expect((await (await readFile(upload("cv.docx", docx(CV_LINES)))).json()).text).toContain("Staff Nurse")
    expect(ai.calls).toHaveLength(0)
  })

  it("leaves a scanned PDF to the browser", async () => {
    const res = await readFile(upload("scan.pdf", pdf([])))
    expect([res.status, await res.json()]).toEqual([200, { scan: true }])
  })

  it("returns the first rows of a sheet and how many there are", async () => {
    const book = new ExcelJS.Workbook()
    const list = book.addWorksheet("Candidates")
    list.addRow(["Candidate Name", "Phone"])
    for (let i = 0; i < 130; i++) list.addRow([`Person ${i}`, 9847000000 + i])
    const { sheet } = await (await readFile(upload("list.xlsx", new Uint8Array(await book.xlsx.writeBuffer())))).json()
    expect([sheet.total, sheet.rows.length, sheet.headers]).toEqual([130, MAX_SHEET_ROWS, ["Candidate Name", "Phone"]])
    const csv = new Uint8Array(Buffer.from("Candidate Name,Phone\nPriya Nair,9847043210\n"))
    expect((await (await readFile(upload("list.csv", csv))).json()).sheet.rows).toHaveLength(1)
  })

  it("refuses wrong files by their content, pictures, and what the section does not take", async () => {
    const exe = new Uint8Array(Buffer.from("MZ\x90\x00 not a pdf"))
    expect((await readFile(upload("cv.pdf", exe))).status).toBe(415)
    expect((await readFile(upload("photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])))).status).toBe(415)
    expect((await readFile(upload("rates.csv", new Uint8Array(Buffer.from("a,b\n1,2")), "payment"))).status).toBe(415)
    const old = await readFile(upload("cv.doc", OLE))
    expect([old.status, (await old.json()).error]).toEqual([422, expect.stringMatching(/PDF or Word Document/)])
    expect((await readFile(upload("cv.pdf", new Uint8Array(4 * 1024 * 1024 + 1)))).status).toBe(413)
    expect(
      (await readFile(new Request("http://localhost/api/drop-to-fill/read?section=candidate", { method: "POST", body: new FormData() })))
        .status,
    ).toBe(400)
  })

  it("never logs what was in the file, and limits each user", async () => {
    const logs: string[] = []
    const spies = (["log", "info", "warn", "error"] as const).map((m) =>
      vi
        .spyOn(console, m)
        .mockImplementation((...args: unknown[]) => void logs.push(args.map((a) => JSON.stringify(a) ?? String(a)).join(" "))),
    )
    const statuses: number[] = []
    try {
      for (let i = 0; i < 11; i++)
        statuses.push(
          (await readFile(upload("cv.pdf", i % 2 ? pdf(CV_LINES) : new Uint8Array(Buffer.from("%PDF-1.4 Priya Kochi"))))).status,
        )
    } finally {
      spies.forEach((s) => s.mockRestore())
    }
    for (const secret of ["Priya", "98470", "Kochi"]) expect(logs.join("\n")).not.toContain(secret)
    expect(statuses[1]).toBe(200)
    expect(statuses[10]).toBe(429)
  })
})

describe("POST /api/drop-to-fill/ask", () => {
  beforeEach(() => {
    reset()
    vi.stubEnv("OPENROUTER_API_KEY", "test-key")
    vi.stubEnv("GROQ_API_KEY", "")
  })
  afterEach(() => vi.unstubAllEnvs())
  const body = { section: "candidate", text: "My name is Priya Nair and I am looking for work as a nurse", missing: ["name"], choices: {} }

  it("answers for people who may save the form", async () => {
    ai.reply = JSON.stringify({ name: "Priya Nair" })
    expect(await (await ask(question(body))).json()).toEqual({ fields: { name: "Priya Nair" }, check: [] })
    auth.state = "forbidden"
    expect((await ask(question(body))).status).toBe(403)
  })
  it("has no answer for money sections or a bank message, and never calls the AI for them", async () => {
    for (const id of ["quotation", "invoice", "payment", "income", "follow_up", "nonsense"])
      expect((await ask(question({ ...body, section: id }))).status).toBe(400)
    expect(await (await ask(question({ ...body, text: BANK_MESSAGES[0] }))).json()).toEqual({ fields: {}, check: [] })
    expect(ai.calls).toHaveLength(0)
  })
  it("sends nothing to the AI when the organisation's AI switch is off", async () => {
    orgAi.on = false
    try {
      expect(await (await ask(question(body))).json()).toEqual({ fields: {}, check: [] })
      expect(ai.calls).toHaveLength(0)
    } finally {
      orgAi.on = true
    }
  })
  it("stays quiet over the limit instead of failing", async () => {
    let last: Response | undefined
    for (let i = 0; i < 11; i++) last = await ask(question({ ...body, text: `${body.text} ${i}` }))
    expect([last!.status, await last!.json()]).toEqual([200, { fields: {}, check: [] }])
    expect(ai.calls).toHaveLength(10)
  })
})
