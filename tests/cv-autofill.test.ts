/**
 * Candidate auto-fill from CV: file-type checks by signature, DOCX/PDF text extraction, validation and grounding of the
 * AI reply, and the POST /api/candidates/extract-cv route (sign-in, permission, AI switch, rate limit, wrong files).
 * OpenRouter is mocked throughout: no test makes a network call.
 */
import { crc32, deflateRawSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const ai = vi.hoisted(() => ({ reply: "", error: null as Error | null, calls: [] as unknown[], opts: [] as Record<string, unknown>[], replies: [] as (string | Error)[] }))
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
  }
})

const gate = vi.hoisted(() => ({ enabled: true }))
vi.mock("@/lib/cv-autofill/service", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/cv-autofill/service")>()
  return {
    ...real,
    cvAutofillAvailability: vi.fn(() => (gate.enabled ? { enabled: true } : { enabled: false, reason: "The AI service is not set up yet." })),
  }
})
vi.mock("@/lib/assistant/rate-limit", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/assistant/rate-limit")>()
  return { ...real, dbRateLimit: vi.fn(async () => ({ ok: true })) }
})

import { CV_FIELDS, CvAiOutputSchema, cvFieldCounts, cvFieldCountText, groundFields, parseModelJson } from "@/lib/cv-autofill/fields"
import { CvFileError, detectCvKind, extractCvText, normaliseCvText, readDocxText, readPdfText } from "@/lib/cv-autofill/extract-text"
import { CvAiReplyError, cvModels, extractCandidateFields } from "@/lib/cv-autofill/service"
import { heuristicFields, missingFields } from "@/lib/cv-autofill/heuristic"
import { OpenRouterError } from "@/lib/assistant/openrouter"
import { POST } from "@/app/api/candidates/extract-cv/route"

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
  "Phone: +91 98765 43210",
  "Email: priya.nair@example.com",
  "B.Sc Nursing, 6 years ICU experience, BLS and ACLS certified.",
]
const CV_TEXT = CV_LINES.join("\n")
const GOOD_REPLY = JSON.stringify({
  name: "Priya Nair",
  phone: "98765 43210",
  email: "priya.nair@example.com",
  jobRole: "Staff Nurse",
  location: "Kochi, Kerala, India",
  notes: "B.Sc Nursing\n6 years ICU experience\nBLS and ACLS certified",
})
const OLE = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])

// ── file type by signature ────────────────────────────────────────────────────────────────────────────────────────────

describe("detectCvKind (magic bytes, not the name)", () => {
  it("accepts a real PDF and a real DOCX", () => {
    expect(detectCvKind("cv.pdf", pdf(["x"]))).toBe("pdf")
    expect(detectCvKind("CV.DOCX", docx(["x"]))).toBe("docx")
  })

  it("reads a .doc that is really a DOCX or PDF as what it is", () => {
    expect(detectCvKind("cv.doc", docx(["x"]))).toBe("docx")
    expect(detectCvKind("cv.doc", pdf(["x"]))).toBe("pdf")
  })

  it("refuses an old binary .doc with a clear 'save as PDF or DOCX' message (422)", () => {
    const err = (() => {
      try {
        detectCvKind("cv.doc", OLE)
      } catch (e) {
        return e as CvFileError
      }
    })()
    expect(err).toBeInstanceOf(CvFileError)
    expect(err?.status).toBe(422)
    expect(err?.message).toMatch(/Save As → PDF or Word Document/)
  })

  it("refuses renamed executables, images and other types", () => {
    const exe = new Uint8Array(Buffer.from("MZ\x90\x00 this program cannot be run in DOS mode"))
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(() => detectCvKind("cv.pdf", exe)).toThrow(/not a PDF/)
    expect(() => detectCvKind("cv.docx", png)).toThrow(/not a Word document/)
    expect(() => detectCvKind("cv.docx", pdf(["x"]))).toThrow(/not a Word document/)
    expect(() => detectCvKind("cv.pdf", docx(["x"]))).toThrow(/not a PDF/)
    expect(() => detectCvKind("cv.txt", new Uint8Array(Buffer.from("Priya Nair")))).toThrow(/Only PDF, DOC or DOCX/)
    expect(() => detectCvKind("cv.exe", exe)).toThrow(/Only PDF, DOC or DOCX/)
    expect(() => detectCvKind("cv.pdf", new Uint8Array())).toThrow(/empty/)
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
    for (const line of ["Priya Nair", "Staff Nurse", "priya.nair@example.com", "+91 98765 43210"]) expect(text).toContain(line)
  })

  it("gives a clear error for a scanned / image-only PDF (no text)", async () => {
    await expect(extractCvText("pdf", pdf([]))).rejects.toThrow(/No readable text.*scanned image/)
  })

  it("gives a clear error for a damaged PDF instead of crashing", async () => {
    await expect(readPdfText(new Uint8Array(Buffer.from("%PDF-1.4\nthis is not a pdf at all")))).rejects.toBeInstanceOf(CvFileError)
  })
})

describe("normaliseCvText", () => {
  it("collapses spaces and blank lines, strips control characters, caps the length", () => {
    expect(normaliseCvText("  A \t B\r\n\r\n\r\n\r\nC\u0007D ")).toBe("A B\n\nC D")
    expect(normaliseCvText("x".repeat(50), 10)).toHaveLength(10)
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

  it("strips unknown keys, trims and bounds values, turns placeholders into null", () => {
    const out = CvAiOutputSchema.parse({ name: "  Priya   Nair ", phone: 9876543210, email: "N/A", jobRole: "x".repeat(500), dob: "1990-01-01" })
    expect(out).toEqual({ name: "Priya Nair", phone: "9876543210", email: null, jobRole: "x".repeat(180), location: null, notes: null })
    expect(out).not.toHaveProperty("dob")
  })

  it("rejects wrong types", () => {
    expect(CvAiOutputSchema.safeParse({ name: { first: "Priya" } }).success).toBe(false)
    expect(CvAiOutputSchema.safeParse(null).success).toBe(false)
    expect(CvAiOutputSchema.safeParse(["Priya"]).success).toBe(false)
  })

  it("keeps values found in the CV and marks them high confidence", () => {
    const { fields, confidence } = groundFields(CvAiOutputSchema.parse(JSON.parse(GOOD_REPLY)), CV_TEXT)
    expect(fields).toMatchObject({ name: "Priya Nair", phone: "98765 43210", email: "priya.nair@example.com", jobRole: "Staff Nurse" })
    expect(confidence).toMatchObject({ name: "high", phone: "high", email: "high", jobRole: "high", location: "high", notes: "low" })
  })

  it("drops an email or phone that is not in the CV (never invented contact details)", () => {
    const ai = CvAiOutputSchema.parse({ name: "Priya Nair", email: "priya@gmail.com", phone: "+91 90000 11111" })
    const { fields, confidence } = groundFields(ai, CV_TEXT)
    expect(fields.email).toBeNull()
    expect(fields.phone).toBeNull()
    expect(confidence.email).toBe("missing")
    expect(confidence.phone).toBe("missing")
  })

  it("refuses a phone with a country code the CV does not have, or one that is not a phone number", () => {
    const cv = "Priya Nair\nMobile 98765 43210"
    expect(groundFields(CvAiOutputSchema.parse({ phone: "+91 98765 43210" }), cv).fields.phone).toBeNull()
    expect(groundFields(CvAiOutputSchema.parse({ phone: "98765 43210" }), cv).fields.phone).toBe("98765 43210")
    expect(groundFields(CvAiOutputSchema.parse({ phone: "12" }), "12").fields.phone).toBeNull()
  })

  it("keeps but flags values not found word for word", () => {
    const { fields, confidence } = groundFields(CvAiOutputSchema.parse({ name: "Priya R. Nair", location: "Cochin" }), CV_TEXT)
    expect(fields.name).toBe("Priya R. Nair")
    expect(confidence.name).toBe("low")
    expect(confidence.location).toBe("low")
    expect(confidence.jobRole).toBe("missing")
  })
})

describe("extractCandidateFields (OpenRouter mocked)", () => {
  beforeEach(() => {
    ai.reply = GOOD_REPLY
    ai.error = null
    ai.calls = []
    ai.opts = []
    ai.replies = []
    vi.stubEnv("OPENROUTER_MODEL", "test/first:free")
    vi.stubEnv("OPENROUTER_FALLBACK_MODELS", "test/second:free")
    vi.stubEnv("OPENROUTER_CV_MODEL", "")
    vi.stubEnv("OPENROUTER_API_KEY", "test-key")
  })
  afterEach(() => vi.unstubAllEnvs())

  it("instant pass finds everything in a typical CV: no AI call at all", async () => {
    const t0 = performance.now()
    const result = await extractCandidateFields(CV_TEXT)
    expect(performance.now() - t0).toBeLessThan(100)
    expect(ai.calls).toHaveLength(0)
    expect(result.meta).toMatchObject({ aiUsed: false })
    expect(result.fields).toMatchObject({
      name: "Priya Nair",
      phone: "+91 98765 43210",
      email: "priya.nair@example.com",
      jobRole: "Staff Nurse",
      location: "Kochi, Kerala, India",
    })
    expect(result.fields.notes).toContain("6 years ICU experience")
  })

  it("asks the AI only for missing fields, racing models in parallel with a small budget", async () => {
    const sparse = "Arun Kumar\nPhone: +91 98470 12345\nEmail: arun@example.com\n" + "x".repeat(50)
    ai.reply = JSON.stringify({ jobRole: "Sales Executive", location: "Kochi", notes: "Sales" })
    const result = await extractCandidateFields(sparse)
    expect(result.fields.jobRole).toBe("Sales Executive")
    expect(result.meta?.aiUsed).toBe(true)
    expect(ai.calls.length).toBeGreaterThanOrEqual(1)
    expect(ai.opts[0]).toMatchObject({
      maxTokens: 900,
      timeoutMs: 7000,
      extra: { reasoning: { effort: "low", exclude: true }, response_format: { type: "json_object" } },
    })
    const [system] = ai.calls[0] as { role: string; content: string }[]
    expect(system.content).toContain('"jobRole"')
    expect(system.content).not.toContain('"phone"')
  })

  it("AI failure returns the instant fields instead of an error", async () => {
    const sparse = "Arun Kumar\nPhone: +91 98470 12345\n" + "y".repeat(60)
    ai.error = new OpenRouterError("rate_limit", 429)
    const result = await extractCandidateFields(sparse)
    expect(result.fields.name).toBe("Arun Kumar")
    expect(result.fields.phone).toContain("98470")
  })

  it("uses the app's configured models, or OPENROUTER_CV_MODEL when set (free-only rule kept)", () => {
    expect(cvModels({ OPENROUTER_MODEL: "a/chat:free" })).toEqual(["a/chat:free"])
    expect(cvModels({ OPENROUTER_MODEL: "a/chat:free", OPENROUTER_CV_MODEL: "z-ai/glm-5.3:free" })).toEqual(["z-ai/glm-5.3:free"])
    expect(cvModels({ OPENROUTER_CV_MODEL: "openai/gpt-5", OPENROUTER_CV_FALLBACK_MODELS: "z-ai/glm-5.3:free" })).toEqual(["z-ai/glm-5.3:free"])
  })

  it("heuristic extraction is grounded and reports missing fields", () => {
    const { fields, confidence } = heuristicFields(CV_TEXT)
    expect(missingFields(fields)).toEqual([])
    expect(confidence.email).toBe("high")
    expect(heuristicFields("just some words here and there ok").fields.name).toBeNull()
  })

  it("throws only when nothing was found locally and the AI reply is invalid", async () => {
    ai.reply = "Sorry, I can't help with that."
    await expect(extractCandidateFields("lorem ipsum dolor sit amet consectetur adipiscing elit sed do")).rejects.toBeInstanceOf(
      CvAiReplyError,
    )
  })
})

describe("R4-03 the name comes from the top of the CV, not from its skills", () => {
  const BODY = ["Test City", "+91 98765 43210", "Skills", "Manual testing", "Test Automation", "Education", "B.Sc Computer Science"]
  const read = async (kind: "docx" | "pdf", lines: string[]) => {
    const bytes = new Uint8Array(kind === "docx" ? docx(lines) : pdf(lines))
    const found = heuristicFields(await extractCvText(kind, bytes))
    const draft = Object.fromEntries(CV_FIELDS.map((k) => [k, found.fields[k] ?? ""])) as Record<(typeof CV_FIELDS)[number], string>
    return { ...found, counts: cvFieldCounts(draft, found) }
  }
  it.each(["docx", "pdf"] as const)("%s: a top line that is not shaped like a name is offered as a guess", async (kind) => {
    const { fields, confidence, counts } = await read(kind, ["QA-HUNT-20261222-CV1", ...BODY, "qa1@example.com"])
    expect(fields).toMatchObject({ name: "QA-HUNT-20261222-CV1", location: "Test City", jobRole: null })
    expect(confidence.name).toBe("low")
    // Phone, email and city are certain; the name and the notes summary are not; there is no job role.
    expect(counts).toEqual({ filled: 5, confident: 3, toCheck: 2 })
  })
  it.each(["docx", "pdf"] as const)("%s: a normal name and one with initials are found", async (kind) => {
    for (const name of ["Priya Nair", "S. K. Nair", "Asha R. Menon"]) {
      const { fields, confidence, counts } = await read(kind, [name, ...BODY])
      expect(fields).toMatchObject({ name, location: "Test City" })
      expect(confidence.name).toBe("high")
      expect(counts).toEqual({ filled: 4, confident: 3, toCheck: 1 })
    }
  })
  it("never takes a skill or a heading for the name", () => {
    for (const line of ["Manual testing", "Test Automation", "Team Management", "Work Experience"])
      expect(heuristicFields(`+91 98765 43210\n${line}\nSkills\n${line}`).fields.name).toBeNull()
    expect(heuristicFields("Skills\nManual testing\nPriya Nair\npriya.nair@example.com").fields.name).toBe("Priya Nair")
    const ai = groundFields(CvAiOutputSchema.parse({ name: "Manual testing" }), "Skills\nManual testing")
    expect(ai.fields.name).toBeNull()
  })
  it("a corrected value counts as found", () => {
    const { fields, confidence } = heuristicFields("QA-22\nTest City")
    const draft = { name: "Asha", phone: "", email: "", jobRole: "", location: "Test City", notes: "" }
    expect(cvFieldCounts(draft, { fields, confidence })).toEqual({ filled: 2, confident: 2, toCheck: 0 })
  })
  it.each([
    ["docx", "Asha Verma"],
    ["docx", "QA-HUNT-20261222-CV1"],
    ["pdf", "Asha Verma"],
  ] as const)("R5-05 %s of %s: the count is the number of filled fields on screen", async (kind, name) => {
    const { fields, counts } = await read(kind, [name, "Software Engineer", ...BODY, "asha.verma@example.com"])
    const onScreen = CV_FIELDS.filter((k) => fields[k])
    expect(onScreen).toHaveLength(6)
    expect(counts.filled).toBe(6)
    expect(counts.confident + counts.toCheck).toBe(6)
    expect(cvFieldCountText(counts)).toBe(`6 of 6 fields filled (${counts.confident} confident + ${counts.toCheck} to check).`)
  })
})

describe("cvAutofillAvailability", () => {
  it("is always on: instant extraction needs no AI setup", async () => {
    const real = (await vi.importActual<typeof import("@/lib/cv-autofill/service")>("@/lib/cv-autofill/service")).cvAutofillAvailability
    expect(real()).toEqual({ enabled: true })
  })
})

// ── route ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

function upload(name: string, bytes: Uint8Array, type = "application/octet-stream") {
  const form = new FormData()
  form.append("file", new File([bytes as BlobPart], name, { type }))
  return new Request("http://localhost/api/candidates/extract-cv", { method: "POST", body: form})
}

describe("POST /api/candidates/extract-cv", () => {
  beforeEach(() => {
    auth.state = "ok"
    gate.enabled = true
    ai.reply = GOOD_REPLY
    ai.error = null
    ai.calls = []
    ai.opts = []
    ai.replies = []
    ;(globalThis as { __misAssistantHits?: Map<string, number[]> }).__misAssistantHits?.clear()
  })

  it("requires sign-in, the candidate-create permission and the candidate module", async () => {
    auth.state = "signed-out"
    expect((await POST(upload("cv.pdf", pdf(CV_LINES)))).status).toBe(401)
    auth.state = "forbidden"
    expect((await POST(upload("cv.pdf", pdf(CV_LINES)))).status).toBe(403)
    auth.state = "module-off"
    expect((await POST(upload("cv.pdf", pdf(CV_LINES)))).status).toBe(403)
    expect(auth.permission).toBe("imports:manage")
    expect(auth.leadType).toBe("candidate")
    expect(ai.calls).toHaveLength(0)
  })

  it("works instantly without AI setup or an AI call", async () => {
    gate.enabled = false
    const res = await POST(upload("cv.pdf", pdf(CV_LINES)))
    expect(res.status).toBe(200)
    expect((await res.json()).fields.name).toBe("Priya Nair")
    expect(ai.calls).toHaveLength(0)
  })

  it("streams instant progress as NDJSON when asked", async () => {
    const form = new FormData()
    form.append("file", new File([pdf(CV_LINES) as BlobPart], "cv.pdf", { type: "application/pdf" }))
    const res = await POST(
      new Request("http://localhost/api/candidates/extract-cv", {
        method: "POST",
        body: form,
        headers: { Accept: "application/x-ndjson" },
      }),
    )
    expect(res.status).toBe(200)
    const lines = (await res.text()).trim().split("\n").map((l) => JSON.parse(l))
    expect(lines[0].stage).toBe("text")
    expect(lines.at(-1).stage).toBe("done")
    expect(lines.at(-1).result.fields.email).toBe("priya.nair@example.com")
    expect(lines.at(-1).result.meta.aiUsed).toBe(false)
  })

  it("rejects wrong file types by content, before any AI call", async () => {
    const exe = new Uint8Array(Buffer.from("MZ\x90\x00 not a pdf"))
    expect((await POST(upload("cv.pdf", exe, "application/pdf"))).status).toBe(415)
    expect((await POST(upload("photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47])))).status).toBe(415)
    const old = await POST(upload("cv.doc", OLE, "application/msword"))
    expect(old.status).toBe(422)
    expect((await old.json()).error).toMatch(/PDF or Word Document/)
    expect(ai.calls).toHaveLength(0)
  })

  it("rejects a file over the size cap and a request without a file", async () => {
    expect((await POST(upload("cv.pdf", new Uint8Array(4 * 1024 * 1024 + 1)))).status).toBe(413)
    const empty = new Request("http://localhost/api/candidates/extract-cv", { method: "POST", body: new FormData() })
    expect((await POST(empty)).status).toBe(400)
  })

  it("returns validated fields for a PDF and a DOCX, and stores nothing", async () => {
    const res = await POST(upload("Priya Nair CV.pdf", pdf(CV_LINES), "application/pdf"))
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    const body = await res.json()
    expect(body.sourceName).toBe("Priya Nair CV.pdf")
    expect(body.fields).toMatchObject({ name: "Priya Nair", email: "priya.nair@example.com", phone: "+91 98765 43210" })

    const res2 = await POST(upload("cv.docx", docx(CV_LINES)))
    expect(res2.status).toBe(200)
    expect((await res2.json()).fields.jobRole).toBe("Staff Nurse")
  })

  it("explains a scanned PDF and an AI failure without crashing", async () => {
    const scanned = await POST(upload("scan.pdf", pdf([])))
    expect(scanned.status).toBe(422)
    expect((await scanned.json()).error).toMatch(/scanned image/)

    // AI down / bad reply no longer blocks a CV the instant pass can read.
    const { OpenRouterError } = await import("@/lib/assistant/openrouter")
    ai.error = new OpenRouterError("rate_limit", 429)
    const busy = await POST(upload("cv.pdf", pdf(CV_LINES)))
    expect(busy.status).toBe(200)
    expect((await busy.json()).fields.name).toBe("Priya Nair")
  })

  it("never logs CV text or extracted details", async () => {
    const logs: string[] = []
    const spies = (["log", "info", "warn", "error"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void logs.push(args.map((a) => JSON.stringify(a) ?? String(a)).join(" "))),
    )
    try {
      await POST(upload("cv.pdf", pdf(CV_LINES)))
      ai.reply = "not json"
      await POST(upload("cv.pdf", pdf(CV_LINES)))
      await POST(upload("scan.pdf", pdf([])))
    } finally {
      spies.forEach((s) => s.mockRestore())
    }
    const all = logs.join("\n")
    for (const pii of ["Priya", "98765", "priya.nair@example.com", "Kochi"]) expect(all).not.toContain(pii)
  })

  it("rate-limits each user", async () => {
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await POST(upload("cv.pdf", pdf(CV_LINES)))).status)
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200])
    expect(statuses[5]).toBe(429)
  })
})

describe("CV drop-zone copy", () => {
  it("stays short: funny heading, compact limit, tiny privacy note", async () => {
    const { readFileSync } = await import("node:fs")
    const path = (await import("node:path")).default
    const src = readFileSync(path.join(process.cwd(), "src/components/candidates/cv-autofill.tsx"), "utf8")
    expect(src).toContain("Drop the CV here ✨")
    expect(src).toContain("PDF or DOCX, up to {CV_MAX_BYTES / 1024 / 1024} MB.")
    expect(src).toContain("Reads instantly. File isn&apos;t stored.")
    expect(src).not.toContain("You check every value before it is used")
    expect(src).not.toContain("CV text is sent to AI (OpenRouter)")
  })
})
