import { writeFileSync } from "node:fs"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "pdf-manager", name: "Manager", email: "pdf-manager@example.com", role: "manager" } },
}))

vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(authState.currentUser.role, permission)) throw new PermissionError("Forbidden")
      return authState.currentUser
    },
  }
})
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { indianNumberInWords, rupeesInWords, type InvoiceDocument } from "@/lib/business-development/invoice-document"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { InvoicePreview, invoicePdfFilename, renderInvoicePdf } from "@/lib/business-development/invoice-pdf"
import {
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
import { DEFAULT_INVOICE_ISSUER } from "@/lib/config/defaults"
import { PermissionError } from "@/lib/session"
import { TEST_ORG_ID } from "./helpers/tenant-fixture"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"
import { setSetting } from "@/lib/settings"

const users = [
  { id: "pdf-manager", name: "Manager", email: "pdf-manager@example.com", role: "manager" },
  { id: "pdf-employee", name: "Employee", email: "pdf-employee@example.com", role: "employee" },
  { id: "pdf-employee-2", name: "Other employee", email: "pdf-employee-2@example.com", role: "employee" },
] as const
const actAs = (u: (typeof users)[number]) => {
  authState.currentUser = { ...u }
}

/** Set INVOICE_PDF_OUT=<dir> to keep the rendered PDFs for visual review. */
const keep = (name: string, pdf: Buffer) => {
  if (process.env.INVOICE_PDF_OUT) writeFileSync(path.join(process.env.INVOICE_PDF_OUT, name), pdf)
}
const pageCount = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length

let client: PGlite

async function acceptedWork(
  companyName: string,
  items: { description: string; quantity: string; unitPrice: string; discount?: string; taxRate?: string }[],
) {
  const { company } = await createCompany({
    name: companyName,
    contact: "Priya Nair",
    phone: "+91 98450 12345",
    email: "accounts@example.com",
    address: "4th Floor, Prestige Tower\nMG Road, Bengaluru 560001",
  })
  const enquiry = await createEnquiry({
    companyId: company.id,
    enquiryDate: "2026-11-01",
    description: "Recruitment support",
    assigneeId: "pdf-employee",
  })
  const quote = await createQuotation({
    enquiryId: enquiry.id,
    quoteDate: "2026-11-02",
    currency: "INR",
    description: "Permanent recruitment – engineering roles",
    items,
  })
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  return { company, quote, order: order! }
}

beforeAll(async () => {
  client = new PGlite()
  const db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const u of users) await ensureTestUserWithOrg(db, u)
  await setSetting(
    "invoiceIssuer",
    {
      ...DEFAULT_INVOICE_ISSUER,
      address: "12 Residency Road\nBengaluru 560025",
      gstin: "29ABCDE1234F1Z5",
      bankName: "HDFC Bank",
      accountName: "Meptor HR Solutions",
      accountNumber: "50200012345678",
      ifsc: "HDFC0001234",
      paymentTerms: "Payment due within 15 days.",
    },
    "pdf-manager",
    db,
    TEST_ORG_ID,
  )
})
afterAll(async () => client?.close())

describe("invoice PDF: amount in words (INR)", () => {
  it("uses the Indian numbering system", () => {
    expect(indianNumberInWords(0)).toBe("Zero")
    expect(indianNumberInWords(118_000)).toBe("One Lakh Eighteen Thousand")
    expect(indianNumberInWords(12_34_56_789)).toBe("Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine")
    expect(rupeesInWords(11_800_050)).toBe("Indian Rupees One Lakh Eighteen Thousand and Fifty Paise Only")
    expect(rupeesInWords(100)).toBe("Indian Rupees One Only")
  })
})

describe("invoice PDF: built from real invoice records", () => {
  it("shows quotation lines, stored totals, amount paid and balance for a full invoice", async () => {
    actAs(users[0])
    const { order, quote } = await acceptedWork("Acme Manufacturing Pvt Ltd", [
      { description: "Senior Mechanical Engineer – placement fee", quantity: "2", unitPrice: "45000", taxRate: "18" },
      { description: "Assessment centre (per candidate)", quantity: "1.5", unitPrice: "3333.33", discount: "500", taxRate: "18" },
    ])
    const invoice = await createInvoice({
      workOrderId: order.id,
      invoiceNumber: "MEP/2026-27/0101",
      invoiceDate: "2026-11-20",
      dueDate: "2026-12-05",
    })
    await recordPayment({
      companyId: order.companyId,
      paymentDate: "2026-11-21",
      amount: "25000",
      currency: "INR",
      method: "NEFT",
      reference: "UTR-PDF-1",
      idempotencyKey: "pdf-pay-1",
      allocations: [{ invoiceId: invoice.id, amount: "25000" }],
    })

    const doc = (await invoiceDocument(invoice.id))!
    const detail = (await invoiceDetail(invoice.id))!
    expect(doc.lines).toHaveLength(2)
    expect(doc.lines[1]).toMatchObject({ quantity: "1.5", unitPriceMinor: 333333, discountMinor: 50000, taxRateBp: 1800 })
    expect([doc.subtotalMinor, doc.discountMinor, doc.taxMinor]).toEqual([quote.subtotalMinor, quote.discountMinor, quote.taxMinor])
    expect(doc.subtotalMinor - doc.discountMinor + doc.taxMinor).toBe(invoice.amountMinor)
    expect(doc.totalMinor).toBe(invoice.amountMinor)
    expect(doc.paidMinor).toBe(2_500_000)
    expect(doc.paidMinor).toBe(detail.allocatedMinor)
    expect(doc.outstandingMinor).toBe(detail.outstandingMinor)
    expect(doc.outstandingMinor).toBe(invoice.amountMinor - 2_500_000)
    expect(doc.status).toBe("Partially paid")
    expect(doc.staged).toBeNull()
    expect(doc.issuer.gstin).toBe("29ABCDE1234F1Z5")
    expect(doc.amountInWords).toMatch(/^Indian Rupees .* Only$/)
    // No logo uploaded in Settings → the built-in Meptor mark (assets/brand/meptor-logo.png) is used.
    expect(doc.issuer.logo).toMatch(/^data:image\/png;base64,/)

    const pdf = await renderInvoicePdf(doc)
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-")
    keep("full-invoice.pdf", pdf)
    expect(pageCount(pdf)).toBe(1)
    expect(invoicePdfFilename(doc.number)).toBe("Invoice MEP_2026-27_0101.pdf")

    // The on-page preview is the same layout rendered as HTML.
    const html = renderToStaticMarkup(createElement(InvoicePreview, { doc }))
    for (const text of ["MEP/2026-27/0101", "Acme Manufacturing Pvt Ltd", "₹1,11,510.00", "₹86,510.00", "Balance due", "HDFC0001234"])
      expect(html).toContain(text)
    expect(html).toContain('src="data:image/png;base64,')
  })

  it("shows a staged invoice as one line for the invoiced amount (no invented tax split)", async () => {
    actAs(users[0])
    const { order } = await acceptedWork("BrightStar Solutions", [
      { description: "Bulk hiring – 10 positions", quantity: "10", unitPrice: "20000", taxRate: "18" },
    ])
    const invoice = await createInvoice({
      workOrderId: order.id,
      invoiceNumber: "MEP/2026-27/0102",
      invoiceDate: "2026-11-20",
      amount: "50000",
    })
    const doc = (await invoiceDocument(invoice.id))!
    expect(doc.lines).toHaveLength(1)
    expect(doc.lines[0]).toMatchObject({ quantity: "1", unitPriceMinor: 5_000_000, grossMinor: 5_000_000, taxRateBp: 0 })
    expect([doc.subtotalMinor, doc.discountMinor, doc.taxMinor, doc.totalMinor]).toEqual([5_000_000, 0, 0, 5_000_000])
    expect(doc.staged).toEqual({ agreedMinor: order.agreedAmountMinor })
    expect(doc.paidMinor).toBe(0)
    expect(doc.outstandingMinor).toBe(5_000_000)
    keep("staged-invoice.pdf", await renderInvoicePdf(doc))
  })

  it("breaks a long invoice across A4 pages", async () => {
    actAs(users[0])
    const items = Array.from({ length: 50 }, (_, i) => ({
      description: `Position ${i + 1}: ${i % 4 === 0 ? "Senior Project Manager (Infrastructure) – retained search including shortlisting, interviews and offer negotiation" : "Site Engineer – placement fee"}`,
      quantity: String(1 + (i % 3)),
      unitPrice: String(12500 + i * 250),
      taxRate: "18",
    }))
    const { order } = await acceptedWork("Keystone Construction", items)
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/2026-27/0103", invoiceDate: "2026-11-20" })
    const doc = (await invoiceDocument(invoice.id))!
    expect(doc.lines).toHaveLength(50)
    const pdf = await renderInvoicePdf(doc)
    keep("long-invoice.pdf", pdf)
    // 50 rows (13 of them three lines tall) need more than two A4 pages; rows and the totals block are never split.
    expect(pageCount(pdf)).toBeGreaterThan(2)
  })

  it("keeps the invoice page's access rules: employees only see work assigned to them", async () => {
    actAs(users[0])
    const { order } = await acceptedWork("Zenith Corp", [{ description: "Placement fee", quantity: "1", unitPrice: "10000" }])
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/2026-27/0104", invoiceDate: "2026-11-20" })
    actAs(users[1])
    expect((await invoiceDocument(invoice.id))?.number).toBe("MEP/2026-27/0104")
    actAs(users[2])
    await expect(invoiceDocument(invoice.id)).rejects.toBeInstanceOf(PermissionError)
  })

  it("renders non-INR currencies without rupee words", async () => {
    actAs(users[0])
    const { order } = await acceptedWork("Gulf Trading LLC", [{ description: "Consulting", quantity: "1", unitPrice: "1000" }])
    const invoice = await createInvoice({ workOrderId: order.id, invoiceNumber: "MEP/2026-27/0105", invoiceDate: "2026-11-20" })
    const doc: InvoiceDocument = { ...(await invoiceDocument(invoice.id))!, currency: "AED", amountInWords: null }
    expect((await renderInvoicePdf(doc)).subarray(0, 5).toString()).toBe("%PDF-")
  })
})
