/** Final round: CV phone through the real upload route, named AI lookups through the real chat route, archived payments on the printed invoice. */
import { readFileSync } from "node:fs"
import { createElement as h } from "react"
import { PGlite } from "@electric-sql/pglite"
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer"
import { drizzle } from "drizzle-orm/pglite"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { me } = vi.hoisted(() => {
  const me = { id: "r17-admin", name: "Admin", email: "r17@example.com", role: "admin" }
  return { me }
})
vi.mock("server-only", () => ({}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => me,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requireLeadTypeModule: async () => undefined,
    requirePermission: async (p: Parameters<typeof can>[1]) => {
      if (!can(me.role as "admin", p)) throw new PermissionError("Forbidden")
      return me
    },
  }
})

import { POST as chat } from "@/app/api/assistant/route"
import { POST as uploadCv } from "@/app/api/candidates/extract-cv/route"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { InvoicePreview } from "@/lib/business-development/invoice-pdf"
import {
  archiveBdRecord,
  createCompany,
  createEnquiry,
  createInvoice,
  createQuotation,
  decideQuotation,
  invoiceDetail,
  invoiceDocument,
  recordPayment,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { CV_FIELDS, cvBlockingFields, cvFieldProblem, type CvExtraction, type CvFieldKey } from "@/lib/cv-autofill/fields"
import { inTurn } from "@/lib/in-turn"
import { isPlaceholderPhone, phoneProblem } from "@/lib/phone"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const ids: Record<string, string> = {}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, me)
  const [stage] = await db.select().from(s.stageDefinitions).limit(1)
  for (const name of ["Joel Thomas", "Meera Nair", "Meera Nair Pillai"]) {
    const [row] = await db
      .insert(s.leads)
      .values({ organisationId: TEST_ORG_ID, leadType: "candidate", name, enquiryDate: "2026-12-20", stageId: stage.id, phone: "+91 98470 12345" })
      .returning({ id: s.leads.id })
    ids[name] = row.id
  }
  const { company } = await createCompany({ name: "Zephyr Foods" })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: "2026-12-01", description: "Staffing" })
  const quote = await createQuotation({
    enquiryId: enquiry.id, quoteDate: "2026-12-02", validUntil: "2027-01-31", currency: "INR",
    items: [{ description: "Staffing", quantity: "1", unitPrice: "1000" }],
  })
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  const invoice = (invoiceNumber: string, amount: string) => createInvoice({ workOrderId: order!.id, invoiceNumber, invoiceDate: "2026-12-05", amount })
  const pay = (key: string, invoiceId: string, amount: string) =>
    recordPayment({ companyId: company.id, paymentDate: "2026-12-06", amount, currency: "INR", reference: key, method: "UPI", idempotencyKey: key, allocations: [{ invoiceId, amount }] })
  const paid = await invoice("INV-R17-1", "400")
  const longer = await invoice("INV-R17-10", "300")
  const archived = await invoice("INV-R17-ARCH", "1")
  await pay("PAY-R17-1", paid.id, "400")
  await pay("PAY-R17-2", longer.id, "100")
  const gone = await pay("PAY-R17-GONE", archived.id, "1")
  await archiveBdRecord({ kind: "payment", id: gone.id, reason: "Entered by mistake" })
  Object.assign(ids, { paid: paid.id, archived: archived.id, quoteNumber: quote.quoteNumber, orderNumber: order!.orderNumber })
}, 120_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("CV phone: file → upload route → check popup", () => {
  beforeEach(() => (globalThis as { __misAssistantHits?: Map<string, number[]> }).__misAssistantHits?.clear())
  const read = async (phone: string) => {
    const lines = ["Asha Verma", "QA Tester", "Test City, India", `qa-hunt-cv@example.com | ${phone}`, "SUMMARY", "Fake CV created only for upload parsing tests.", "EXPERIENCE", "QA Tester, Example Company, 2023-2026", "Manual testing, Excel, reporting.", "EDUCATION", "BSc, Example University"]
    const pdf = await renderToBuffer(h(Document, null, h(Page, null, ...lines.map((l, i) => h(Text, { key: i }, l)))) as never)
    const body = new FormData()
    body.append("file", new File([new Uint8Array(pdf)], "cv.pdf", { type: "application/pdf" }))
    const res = await uploadCv(new Request("http://localhost/api/candidates/extract-cv", { method: "POST", body, headers: { Accept: "application/x-ndjson" } }))
    expect(res.status).toBe(200)
    const result = (await res.text()).trim().split("\n").map((l) => JSON.parse(l)).at(-1).result as CvExtraction
    return { result, draft: Object.fromEntries(CV_FIELDS.map((k) => [k, result.fields[k] ?? ""])) as Record<CvFieldKey, string> }
  }

  it.each([["9999999994", "9999999994"], ["99999\u201399994", "99999 99994"], ["+91 9876543210", "+91 9876543210"], ["999999999", "999999999"], ["98470123456", "98470123456"]])(
    "%s is shown, flagged and blocks Apply until corrected",
    async (printed, shown) => {
      const { result, draft } = await read(printed)
      expect(result.fields.phone).toBe(shown)
      expect(result.confidence.phone).toBe("low")
      expect(CV_FIELDS.filter((k) => draft[k])).toHaveLength(6)
      expect(cvBlockingFields(draft)).toEqual(["phone"])
      expect(cvFieldProblem("phone", draft.phone)).toBeTruthy()
      expect(cvBlockingFields({ ...draft, phone: "98470 12345" })).toEqual([])
      expect(cvBlockingFields({ ...draft, phone: "" })).toEqual([])
    },
  )
  it("a real number is certain and blocks nothing", async () => {
    const { result, draft } = await read("98470 12345")
    expect([result.fields.phone, result.confidence.phone]).toEqual(["98470 12345", "high"])
    expect(cvBlockingFields(draft)).toEqual([])
  })
  it("the popup's Apply button uses that rule", () => {
    const popup = readFileSync("src/components/candidates/cv-autofill.tsx", "utf8")
    expect(popup).toContain("disabled={!counts.filled || blocking.length > 0}")
    expect(popup).toContain("if (cvBlockingFields(draft).length) return")
  })
  it("sequential numbers are refused everywhere a phone is typed; ordinary ones are not", () => {
    for (const bad of ["9876543210", "+91 98765 43210", "09876543210", "1234567890", "0123456789", "8765432109"]) {
      expect(isPlaceholderPhone(bad), bad).toBe(true)
      expect(phoneProblem(bad), bad).toMatch(/valid phone number/)
    }
    for (const ok of ["98470 12345", "+91 98111 22233", "0484 234 5678", "+44 7700 900123"]) expect(phoneProblem(ok), ok).toBeNull()
  })
})

describe("AI: a named record is that record", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    ;(globalThis as { __misAssistantHits?: Map<string, number[]> }).__misAssistantHits?.clear()
  })
  const ask = async (question: string) => {
    vi.stubEnv("OPENROUTER_API_KEY", "")
    const res = await chat(new Request("http://localhost/api/assistant", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: question }] }) }))
    const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l))
    expect(events.filter((e) => e.t === "error")).toEqual([])
    const meta = events.find((e) => e.t === "meta")
    return { text: events.filter((e) => e.t === "delta").map((e) => e.text).join(""), records: (meta?.records ?? []) as { title: string; link: { href: string }; fields: { label: string; value: string }[] }[] }
  }

  it.each(["Find candidate Arun Thomas", "Arun Thomas", "What stage is Arun Thomas in?", "Is Arun Thomas a candidate?"])("%s: never Joel Thomas", async (q) => {
    const { text, records } = await ask(q)
    expect(records).toEqual([])
    expect(text).toContain('couldn\'t find a matching record in the available MIS data for "Arun Thomas"')
    expect(text).toContain("Similar names, which are different records: Joel Thomas")
  })
  it("the exact name wins over a longer one, with a link; the phone when asked for", async () => {
    const { records } = await ask("Show candidate meera nair")
    expect(records.map((r) => r.title)).toEqual(["Meera Nair"])
    expect(records[0].link.href).toContain(ids["Meera Nair"])
    expect((await ask("Phone number of Meera Nair")).text).toContain("+91 98470 12345")
  })

  it.each(["Show invoice INV-R17-1", "Tell me about invoice INV-R17-1", "What is the status of invoice INV-R17-1?", "How much is outstanding on INV-R17-1?", "Is invoice INV-R17-1 paid?", "balance of inv-r17-1"])(
    "%s: this invoice's own figures and link",
    async (q) => {
      const { text, records } = await ask(q)
      expect(records.map((r) => r.title)).toEqual(["INV-R17-1"])
      expect(records[0].link.href).toBe(`/dashboard/invoices/${ids.paid}`)
      expect(records[0].fields).toEqual(expect.arrayContaining([{ label: "Amount", value: "₹400" }, { label: "Paid", value: "₹400" }, { label: "Outstanding", value: "₹0" }]))
      expect(text).toMatch(/^\*\*BD invoice INV-R17-1\*\*\n- \*\*Amount:\*\* ₹400\n- \*\*Paid:\*\* ₹400\n- \*\*Outstanding:\*\* ₹0\n- \*\*Company:\*\* Zephyr Foods/)
    },
  )
  it("quotation, work order and payment by number; an unknown number is said to be unknown", async () => {
    const quote = await ask(`Show quotation ${ids.quoteNumber}`)
    expect(quote.records.map((r) => r.title)).toEqual([ids.quoteNumber])
    expect(quote.text).toContain("₹1,000")
    expect((await ask(`Show work order ${ids.orderNumber}`)).records.map((r) => r.title)).toEqual([ids.orderNumber])
    const payment = await ask("Show payment PAY-R17-2")
    expect(payment.records.map((r) => [r.title, r.link.href])).toEqual([["PAY-R17-2", "/dashboard/payments"]])
    expect(payment.text).toContain("₹100")
    const none = await ask("Show invoice INV-404")
    expect(none.records).toEqual([])
    expect(none.text).toMatch(/couldn't find a matching BD invoice for "INV-404"/)
    expect((await ask("Show payment PAY-R17-GONE")).records).toEqual([])
  })
})

describe("archived payments are not on the client's invoice", () => {
  it("balance, preview and PDF data agree; the page history keeps the payment", async () => {
    const detail = await invoiceDetail(ids.archived)
    expect(detail).toMatchObject({ allocatedMinor: 0, outstandingMinor: 100 })
    expect(detail!.allocations).toHaveLength(1)
    const doc = await invoiceDocument(ids.archived)
    expect(doc).toMatchObject({ payments: [], paidMinor: 0, outstandingMinor: 100 })
    expect(renderToStaticMarkup(h(InvoicePreview, { doc: doc! }))).not.toContain("Payments received")
    const paid = await invoiceDocument(ids.paid)
    expect(paid!.payments).toHaveLength(1)
    expect(paid!.payments.reduce((n, p) => n + p.amountMinor, 0)).toBe(paid!.paidMinor)
  })
})

describe("one transaction, one query at a time", () => {
  it("inTurn starts a read only when the one before it has finished", async () => {
    const log: string[] = []
    const read = (n: string) => async () => {
      log.push(`start ${n}`)
      await new Promise((r) => setTimeout(r, 2))
      log.push(`end ${n}`)
      return n
    }
    expect(await inTurn(read("a"), read("b"))).toEqual(["a", "b"])
    expect(log).toEqual(["start a", "end a", "start b", "end b"])
  })
  it("no Business Development service fans out queries", () => {
    for (const f of ["companies", "enquiries", "payments", "quotations", "invoices", "reports"])
      expect(readFileSync(`src/lib/business-development/${f}.ts`, "utf8"), f).not.toMatch(/await Promise\.all\(/)
  })
})
