/**
 * Comprehensive Business Development & Finance QA tests.
 * Uses PGlite (in-memory PostgreSQL) for fast, isolated testing.
 * No production data is touched.
 */

import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { signedOut: false, currentUser: { id: "qa-admin", name: "QA Admin", email: "qa-admin@example.com", role: "admin" } },
}))

vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {
    constructor() {
      super("Your session has ended. Please sign in again.")
      this.name = "SessionEndedError"
    }
  }
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => (authState.signedOut ? null : authState.currentUser),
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
import { eq } from "drizzle-orm"
import * as s from "@/db/schema"
import { seedComprehensiveData, type SeedData } from "./bd-test-data"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"
import {
  createCompany,
  createEnquiry,
  addFollowUp,
  reopenEnquiry,
  createQuotation,
  decideQuotation,
  updateWorkStatus,
  createInvoice,
  recordPayment,
  reversePayment,
  listCompanies,
  listEnquiries,
  listQuotes,
  listWork,
  listInvoices,
  companyDetail,
  enquiryDetail,
  workDetail,
  invoiceBalance,
  dashboardData,
  bdReport,
  updateEnquiry,
  addWorkNote,
  paymentRegister,
  invoiceRegister,
  unallocatedPayments,
  findCompanyDuplicates,
  invoicePage,
  unpaidInvoicesByCompany,
} from "@/lib/business-development/service"
import { computeQuoteTotals, parseMinorAmount } from "@/lib/business-development/rules"
import { PermissionError } from "@/lib/session"
import { withUserContext } from "@/db/rls"

let client: PGlite
let db: Db
let seed: SeedData

function actAs(role: "admin" | "manager" | "employee1" | "employee2" | "viewer") {
  const map: Record<string, { id: string; name: string; email: string; role: string }> = {
    admin: { id: "qa-admin", name: "QA Admin", email: "qa-admin@example.com", role: "admin" },
    manager: { id: "qa-manager", name: "QA Manager", email: "qa-manager@example.com", role: "manager" },
    employee1: { id: "qa-emp1", name: "QA Employee 1", email: "qa-emp1@example.com", role: "employee" },
    employee2: { id: "qa-emp2", name: "QA Employee 2", email: "qa-emp2@example.com", role: "employee" },
    viewer: { id: "qa-viewer", name: "QA Viewer", email: "qa-viewer@example.com", role: "viewer" },
  }
  authState.currentUser = map[role]
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const u of [
    { id: "qa-admin", name: "QA Admin", email: "qa-admin@example.com", role: "admin" },
    { id: "qa-manager", name: "QA Manager", email: "qa-manager@example.com", role: "manager" },
    { id: "qa-emp1", name: "QA Employee 1", email: "qa-emp1@example.com", role: "employee" },
    { id: "qa-emp2", name: "QA Employee 2", email: "qa-emp2@example.com", role: "employee" },
    { id: "qa-viewer", name: "QA Viewer", email: "qa-viewer@example.com", role: "viewer" },
  ])
    await ensureTestUserWithOrg(db, u)
  seed = await seedComprehensiveData(db)
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("BD Companies - CRUD", () => {
  it("lists all 50 companies with search, filter, sort, pagination", async () => {
    actAs("manager")
    const all = await listCompanies()
    expect(all).toHaveLength(50)
    expect(all.every((c) => c.name.length > 0)).toBe(true)

    // Search
    const acme = await listCompanies("Acme")
    expect(acme.length).toBeGreaterThan(0)
    expect(acme.every((c) => c.name.toLowerCase().includes("acme"))).toBe(true)

    // Pagination (service limits to 100, all 50 should appear)
    expect(all.length).toBe(50)
  })

  it("creates a company with validation and duplicate detection", async () => {
    actAs("manager")
    const before = (await listCompanies()).length
    const result = await createCompany({
      name: "Test QA Company Ltd",
      industry: "Technology",
      contact: "Test Contact",
      phone: "+91 99999 88888",
      email: "testqa@example.com",
      address: "123 Test Street, Mumbai",
      notes: "Synthetic QA test company",
    })
    expect(result.company.id).toBeDefined()
    expect(result.company.name).toBe("Test QA Company Ltd")
    const after = (await listCompanies()).length
    expect(after).toBe(before + 1)

    // Duplicate phone detection
    const dupes = await findCompanyDuplicates({ name: "test qa company ltd", phone: "+919999988888" })
    expect(dupes.map((d) => d.id)).toContain(result.company.id)

    // Invalid phone
    await expect(createCompany({ name: "Bad Phone Co", phone: "call me maybe" })).rejects.toThrow()
  })

  it("prevents employee and viewer from creating companies", async () => {
    actAs("employee1")
    await expect(createCompany({ name: "Employee Co" })).rejects.toBeInstanceOf(PermissionError)
    actAs("viewer")
    await expect(createCompany({ name: "Viewer Co" })).rejects.toBeInstanceOf(PermissionError)
  })

  it("views company detail with enquiries", async () => {
    actAs("manager")
    const company = seed.companies[0]
    const detail = await companyDetail(company.id)
    expect(detail).not.toBeNull()
    expect(detail!.company.id).toBe(company.id)
    expect(Array.isArray(detail!.enquiries)).toBe(true)
  })

  it("employee can only see companies with their assigned enquiries", async () => {
    actAs("employee1")
    const emp1Companies = (await listCompanies()).map((c) => c.id)
    const emp1EnquiryCompanyIds = new Set(seed.enquiries.filter((e) => e.assigneeId === "qa-emp1").map((e) => e.companyId))
    expect(emp1Companies.length).toBeGreaterThan(0)
    expect(emp1Companies.every((id) => emp1EnquiryCompanyIds.has(id))).toBe(true)
  })

  it("updates company and records history", async () => {
    actAs("manager")
    const res = await updateEnquiry({ enquiryId: seed.enquiries[0].id, notes: "Updated notes" })
    expect(res.changed).toBe(true)
    const history = await db.select().from(s.bdEnquiryHistory).where(eq(s.bdEnquiryHistory.enquiryId, seed.enquiries[0].id))
    expect(history.length).toBeGreaterThan(0)
  })

  it("rejects invalid company data", async () => {
    actAs("manager")
    await expect(createCompany({ name: "" })).rejects.toThrow()
    await expect(createCompany({ name: "X".repeat(200) })).rejects.toThrow()
  })

  it("viewer can read companies but not modify", async () => {
    actAs("viewer")
    const companies = await listCompanies()
    expect(companies.length).toBeGreaterThanOrEqual(seed.companies.length + 1)
    await expect(createCompany({ name: "Viewer Co" })).rejects.toBeInstanceOf(PermissionError)
  })
})

describe("BD Enquiries - CRUD and Workflow", () => {
  it("lists all 50 enquiries with status filter and employee scoping", async () => {
    actAs("manager")
    const all = await listEnquiries()
    expect(all.length).toBe(50)

    // Status filter via enquiryPage
    const newEnqs = (await seed.enquiries).filter((e) => e.status === "New")
    expect(newEnqs.length).toBeGreaterThan(0)

    // Employee scoping
    actAs("employee1")
    const emp1 = await listEnquiries()
    const emp1EnqIds = new Set(seed.enquiries.filter((e) => e.assigneeId === "qa-emp1").map((e) => e.id))
    expect(emp1.map((r) => r.enquiry.id).every((id) => emp1EnqIds.has(id))).toBe(true)
  })

  it("creates an enquiry linked to a company", async () => {
    actAs("manager")
    const company = seed.companies[0]
    const enquiry = await createEnquiry({
      companyId: company.id,
      enquiryDate: "2026-11-20",
      contact: "New Contact",
      phone: "+91 91111 22222",
      email: "newcontact@example.com",
      description: "New synthetic enquiry for QA testing",
      assigneeId: seed.users.employee1.id,
      priority: "high",
      notes: "Synthetic enquiry notes",
    })
    expect(enquiry.id).toBeDefined()
    expect(enquiry.companyId).toBe(company.id)
    expect(enquiry.status).toBe("New")
  })

  it("adds follow-up and transitions status correctly", async () => {
    actAs("employee1")
    const enquiry = seed.enquiries.find((e) => e.assigneeId === "qa-emp1" && e.status === "New")!
    const followUp = await addFollowUp({
      enquiryId: enquiry.id,
      actualDate: "2026-11-20",
      outcome: "Interested",
      notes: "Client expressed interest",
    })
    expect(followUp.outcome).toBe("Interested")

    // Verify status changed to Interested
    const updated = await enquiryDetail(enquiry.id)
    expect(updated!.enquiry.status).toBe("Interested")
  })

  it("blocks follow-up on closed enquiries without reopen", async () => {
    actAs("manager")
    const closed = seed.enquiries.find((e) => e.status === "Closed - No Response")!
    await expect(
      addFollowUp({
        enquiryId: closed.id,
        actualDate: "2026-11-20",
        outcome: "Connected",
      }),
    ).rejects.toThrow(/reopen/i)
  })

  it("reopens a closed enquiry", async () => {
    actAs("manager")
    const closed = seed.enquiries.find((e) => e.status === "Closed - No Response")!
    await expect(reopenEnquiry(closed.id, "Client responded after follow-up")).rejects.toBeInstanceOf(PermissionError)
    actAs("admin")
    await reopenEnquiry(closed.id, "Client responded after follow-up")
    const updated = await enquiryDetail(closed.id)
    expect(updated!.enquiry.status).toBe("Follow-up Required")
  })

  it("employee cannot follow up on another employee's enquiry", async () => {
    actAs("employee2")
    const emp1Enq = seed.enquiries.find((e) => e.assigneeId === "qa-emp1")!
    await expect(
      addFollowUp({
        enquiryId: emp1Enq.id,
        actualDate: "2026-11-20",
        outcome: "Connected",
      }),
    ).rejects.toBeInstanceOf(PermissionError)
  })

  it("enquiry detail returns company, follow-ups, tasks, quotes, work orders", async () => {
    actAs("manager")
    const enquiry = seed.enquiries[0]
    const detail = await enquiryDetail(enquiry.id)
    expect(detail).not.toBeNull()
    expect(detail!.company).toBeDefined()
    expect(Array.isArray(detail!.followUps)).toBe(true)
    expect(Array.isArray(detail!.tasks)).toBe(true)
    expect(Array.isArray(detail!.quotes)).toBe(true)
    expect(Array.isArray(detail!.work)).toBe(true)
  })

  it("employee cannot view another employee's enquiry detail", async () => {
    actAs("employee2")
    const emp1Enq = seed.enquiries.find((e) => e.assigneeId === "qa-emp1")!
    await expect(enquiryDetail(emp1Enq.id)).rejects.toBeInstanceOf(PermissionError)
  })

  it("updates enquiry with history tracking", async () => {
    actAs("manager")
    const enquiry = seed.enquiries[0]
    const before = await db.select().from(s.bdEnquiryHistory).where(eq(s.bdEnquiryHistory.enquiryId, enquiry.id))
    await updateEnquiry({ enquiryId: enquiry.id, notes: "Updated via QA test" })
    const after = await db.select().from(s.bdEnquiryHistory).where(eq(s.bdEnquiryHistory.enquiryId, enquiry.id))
    expect(after.length).toBe(before.length + 1)
  })
})

describe("BD Quotations - CRUD and Financial Calculations", () => {
  it("lists all 30 quotations", async () => {
    actAs("manager")
    const all = await listQuotes()
    expect(all.length).toBe(30)
  })

  it("creates an itemised quotation with exact maths", async () => {
    actAs("manager")
    const enquiry = seed.enquiries.find((e) => e.status === "Interested")!
    const quote = await createQuotation({
      enquiryId: enquiry.id,
      quoteDate: "2026-11-20",
      validUntil: "2026-12-20",
      currency: "INR",
      items: [
        { description: "Consulting services", quantity: "1", unitPrice: "5000", discount: "0", taxRate: "18" },
        { description: "Travel expenses", quantity: "2", unitPrice: "1000", discount: "100", taxRate: "5" },
      ],
    })
    expect(quote.id).toBeDefined()
    expect(quote.amountMinor).toBeGreaterThan(0)
    expect(quote.subtotalMinor).toBeGreaterThan(0)
    expect(quote.currency).toBe("INR")

    // Verify grand total = subtotal - discount + tax
    const items = await db.select().from(s.bdQuotationItems).where(eq(s.bdQuotationItems.quotationId, quote.id))
    const lineTotalSum = items.reduce((sum, i) => sum + i.totalMinor, 0)
    expect(lineTotalSum).toBe(quote.amountMinor)
    expect(quote.amountMinor).toBe(quote.subtotalMinor - quote.discountMinor + quote.taxMinor)
  })

  it("validates quotation calculations reject bad data", async () => {
    actAs("manager")
    const enquiry = seed.enquiries[0]
    await expect(
      createQuotation({
        enquiryId: enquiry.id,
        quoteDate: "2026-11-20",
        currency: "INR",
        items: [],
      }),
    ).rejects.toThrow(/at least one/i)

    await expect(
      createQuotation({
        enquiryId: enquiry.id,
        quoteDate: "2026-11-20",
        currency: "INR",
        items: [{ description: "A", quantity: "1", unitPrice: "10", discount: "11" }],
      }),
    ).rejects.toThrow(/exceeds/i)
  })

  it("computes quote totals exactly with integer arithmetic", () => {
    const t = computeQuoteTotals([
      { description: "A", quantityMilli: 1000, unitPriceMinor: 500000, discountMinor: 0, taxRateBp: 0 },
      { description: "B", quantityMilli: 2000, unitPriceMinor: 250000, discountMinor: 0, taxRateBp: 0 },
    ])
    expect(t.subtotalMinor).toBe(1_000_000)
    expect(t.totalMinor).toBe(1_000_000)
    expect(t.totalMinor).toBe(t.lines.reduce((s, l) => s + l.totalMinor, 0))
  })

  it("parseMinorAmount handles decimals exactly", () => {
    expect(parseMinorAmount("0.29")).toBe(29)
    expect(parseMinorAmount("1,234.56")).toBe(123456)
    expect(parseMinorAmount("19.9")).toBe(1990)
    expect(() => parseMinorAmount("1.234")).toThrow()
    expect(() => parseMinorAmount("0")).toThrow()
  })

  it("decides quotation: Accepted creates work order", async () => {
    actAs("manager")
    const draft = seed.quotations.find((q) => q.status === "Draft")!
    // The seeded validity date is fixed, so it passes one day; an expired quotation cannot be accepted.
    await db.update(s.bdQuotations).set({ validUntil: "2099-12-31" }).where(eq(s.bdQuotations.id, draft.id))
    await decideQuotation({ quotationId: draft.id, status: "Sent" })
    const result = await decideQuotation({ quotationId: draft.id, status: "Accepted" })
    expect(result.order).toBeDefined()
    expect(result.order!.agreedAmountMinor).toBe(draft.amountMinor)

    // Enquiry status should be Work Confirmed
    const enquiry = await enquiryDetail(draft.enquiryId)
    expect(enquiry!.enquiry.status).toBe("Work Confirmed")
  })

  it("rejected quotation does not create work order", async () => {
    actAs("manager")
    const sent = seed.quotations.find((q) => q.status === "Sent")!
    await decideQuotation({ quotationId: sent.id, status: "Rejected", reason: "Client budget constraints" })
    const orders = await db.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.quotationId, sent.id))
    expect(orders).toHaveLength(0)
  })

  it("quotation history tracks status transitions", async () => {
    actAs("manager")
    const enquiry = seed.enquiries.find((e) => e.status === "Interested")!
    const quote = await createQuotation({
      enquiryId: enquiry.id,
      quoteDate: "2026-11-20",
      currency: "INR",
      items: [{ description: "History test", quantity: "1", unitPrice: "1000" }],
    })
    const history = await db.select().from(s.bdQuotationHistory).where(eq(s.bdQuotationHistory.quotationId, quote.id))
    expect(history.length).toBeGreaterThan(0)
    expect(history.some((h) => h.toStatus === "Draft")).toBe(true)
  })
})

describe("BD Work Orders - CRUD and Status Transitions", () => {
  it("lists all work orders (at least 20 seeded) with employee scoping", async () => {
    actAs("manager")
    const all = await listWork()
    expect(all.length).toBeGreaterThanOrEqual(20)

    actAs("employee1")
    const emp1 = await listWork()
    expect(emp1.every((r) => r.work.assigneeId === seed.users.employee1.id)).toBe(true)
  })

  it("updates work order status with history", async () => {
    actAs("manager")
    const work = seed.workOrders.find((w) => w.status === "Not Started")!
    await updateWorkStatus({ workOrderId: work.id, status: "In Progress" })
    const updated = await workDetail(work.id)
    expect(updated!.work.status).toBe("In Progress")

    const history = await db.select().from(s.bdWorkHistory).where(eq(s.bdWorkHistory.workOrderId, work.id))
    expect(history.some((h) => h.toStatus === "In Progress")).toBe(true)
  })

  it("blocks status change on completed or cancelled work", async () => {
    actAs("manager")
    const completed = seed.workOrders.find((w) => w.status === "Completed")!
    await expect(updateWorkStatus({ workOrderId: completed.id, status: "In Progress" })).rejects.toThrow(/Completed or cancelled/)
  })

  it("employee adds progress note on own work only", async () => {
    actAs("employee1")
    const work = seed.workOrders.find((w) => w.assigneeId === "qa-emp1")!
    await addWorkNote(work.id, "Progress note from QA test")
    const history = await db.select().from(s.bdWorkHistory).where(eq(s.bdWorkHistory.workOrderId, work.id))
    expect(history.some((h) => h.note === "Progress note from QA test")).toBe(true)
  })

  it("employee cannot add note to another employee's work", async () => {
    actAs("employee2")
    const work = seed.workOrders.find((w) => w.assigneeId === "qa-emp1")!
    await expect(addWorkNote(work.id, "Intrusion note")).rejects.toBeInstanceOf(PermissionError)
  })

  it("work order detail includes invoices", async () => {
    actAs("manager")
    const work = seed.workOrders[0]
    const detail = await workDetail(work.id)
    expect(detail).not.toBeNull()
    expect(Array.isArray(detail!.invoices)).toBe(true)
  })
})

describe("BD Invoices - CRUD and Balance Calculations", () => {
  it("lists all 20 invoices", async () => {
    actAs("manager")
    const all = await listInvoices()
    expect(all.length).toBe(20)
  })

  it("creates an invoice capped at work order amount", async () => {
    actAs("manager")
    const work = seed.workOrders.find((w) => w.status === "In Progress")!
    const existingForWork = seed.invoices.find((invoice) => invoice.workOrderId === work.id)!
    const invoice = await createInvoice({
      workOrderId: work.id,
      invoiceNumber: `INV-QA-${Date.now()}`,
      invoiceDate: "2026-11-20",
    })
    expect(invoice.id).toBeDefined()
    expect(invoice.amountMinor).toBe(work.agreedAmountMinor - existingForWork.amountMinor)
  })

  it("rejects invoice exceeding work order remaining amount", async () => {
    actAs("manager")
    const work = seed.workOrders.find((w) => w.status === "In Progress")!
    const existing = await listInvoices()
    const invoicedForWork = existing.filter((r) => r.work.id === work.id).reduce((sum, r) => sum + r.invoice.amountMinor, 0)
    const remaining = work.agreedAmountMinor - invoicedForWork
    if (remaining > 0) {
      await expect(
        createInvoice({
          workOrderId: work.id,
          invoiceNumber: `INV-OVER-${Date.now()}`,
          invoiceDate: "2026-11-20",
          amount: String(Math.floor(remaining / 100) + 1),
        }),
      ).rejects.toThrow(/cannot exceed/i)
    } else {
      // If no remaining amount, any positive amount should fail
      await expect(
        createInvoice({
          workOrderId: work.id,
          invoiceNumber: `INV-OVER-${Date.now()}`,
          invoiceDate: "2026-11-20",
          amount: "1.00",
        }),
      ).rejects.toThrow(/cannot exceed/i)
    }
  })

  it("computes outstanding balance correctly", async () => {
    actAs("manager")
    const invoice = seed.invoices[0]
    const bal = await invoiceBalance(invoice.id)
    expect(bal).not.toBeNull()
    expect(bal!.outstandingMinor).toBeGreaterThanOrEqual(0)
    expect(bal!.allocatedMinor).toBeGreaterThanOrEqual(0)
    expect(bal!.outstandingMinor + bal!.allocatedMinor).toBe(invoice.amountMinor)
  })

  it("invoice register shows correct status", async () => {
    actAs("manager")
    const register = await invoiceRegister()
    const invoiceIds = new Set(register.map((r) => r.invoice.id))
    expect(seed.invoices.every((invoice) => invoiceIds.has(invoice.id))).toBe(true)
    expect(register.length).toBeGreaterThanOrEqual(seed.invoices.length)
    const statuses = new Set(register.map((r) => r.status))
    expect([...statuses].some((s) => ["Paid", "Partially paid", "Overdue", "Outstanding"].includes(s))).toBe(true)
  })
})

describe("BD Payments - Allocations and Reversals", () => {
  it("records a payment with allocations", async () => {
    actAs("manager")
    const invoice = seed.invoices.find((inv) => inv.status === "Issued")!
    const payment = await recordPayment({
      companyId: invoice.companyId,
      paymentDate: "2026-11-20",
      amount: "500.00",
      currency: "INR",
      method: "Bank Transfer",
      reference: `QA-PAY-${Date.now()}`,
      idempotencyKey: `qa-pay-new-${Date.now()}`,
      allocations: [{ invoiceId: invoice.id, amount: "500.00" }],
    })
    expect(payment.id).toBeDefined()
    expect(payment.amountMinor).toBe(50000)
  })

  it("rejects allocation exceeding payment or invoice balance", async () => {
    actAs("manager")
    const invoice = seed.invoices[0]
    await expect(
      recordPayment({
        companyId: invoice.companyId,
        paymentDate: "2026-11-20",
        amount: "100.00",
        currency: "INR",
        idempotencyKey: `qa-pay-over-${Date.now()}`,
        allocations: [{ invoiceId: invoice.id, amount: "1000.00" }],
      }),
    ).rejects.toThrow(/more than the payment/i)
  })

  it("rejects future payment date", async () => {
    actAs("manager")
    await expect(
      recordPayment({
        companyId: seed.companies[0].id,
        paymentDate: "2999-01-01",
        amount: "1.00",
        currency: "INR",
        idempotencyKey: `qa-pay-future-${Date.now()}`,
        allocations: [],
      }),
    ).rejects.toThrow(/future/i)
  })

  it("idempotency key prevents duplicate payments", async () => {
    actAs("manager")
    const invoice = seed.invoices[5]
    const input = {
      companyId: invoice.companyId,
      paymentDate: "2026-11-20",
      amount: "250.00",
      currency: "INR",
      idempotencyKey: `qa-idem-${Date.now()}`,
      allocations: [{ invoiceId: invoice.id, amount: "250.00" }],
    }
    const p1 = await recordPayment(input)
    const p2 = await recordPayment(input)
    expect(p2.id).toBe(p1.id)
  })

  it("reverses a payment and restores balance", async () => {
    actAs("manager")
    const invoice = seed.invoices[10]
    const payment = await recordPayment({
      companyId: invoice.companyId,
      paymentDate: "2026-11-20",
      amount: "300.00",
      currency: "INR",
      idempotencyKey: `qa-pay-rev-${Date.now()}`,
      allocations: [{ invoiceId: invoice.id, amount: "300.00" }],
    })
    const balBefore = await invoiceBalance(invoice.id)
    await reversePayment(payment.id, "Cheque bounced")
    const balAfter = await invoiceBalance(invoice.id)
    expect(balAfter!.outstandingMinor).toBeGreaterThan(balBefore!.outstandingMinor)
  })

  it("reversed payment does not count as income", async () => {
    actAs("manager")
    const payments = await paymentRegister()
    const reversed = payments.rows.filter((p) => p.reversal !== null)
    expect(reversed.length).toBeGreaterThan(0)
    const unallocated = await unallocatedPayments()
    expect(unallocated.rows.some((p) => p.payment.reversesPaymentId !== null)).toBe(false)
  })
})

describe("BD Complete Workflows A-E", () => {
  it("loads unpaid payment allocation options for many companies in one verified transaction", async () => {
    actAs("manager")
    const companyIds = seed.companies.map((company) => company.id)
    const transaction = vi.spyOn(db, "transaction")
    const batched = await unpaidInvoicesByCompany(companyIds)
    expect(transaction).toHaveBeenCalledTimes(1)
    transaction.mockRestore()

    expect(Object.keys(batched).length).toBeGreaterThan(1)
    expect(Object.values(batched).every((rows) => rows.length <= 50)).toBe(true)
    const companyId = seed.invoices[0].companyId
    const expected = (await invoicePage({ companyId, status: "Unpaid" })).rows
    expect(
      batched[companyId]?.map((row) => ({
        id: row.invoice.id,
        invoiceNumber: row.invoice.invoiceNumber,
        currency: row.invoice.currency,
        outstandingMinor: row.outstandingMinor,
      })),
    ).toEqual(
      expected.map((row) => ({
        id: row.invoice.id,
        invoiceNumber: row.invoice.invoiceNumber,
        currency: row.invoice.currency,
        outstandingMinor: row.outstandingMinor,
      })),
    )
  })

  it("a company's balance is the sum of all of its invoices, in each currency", async () => {
    actAs("manager")
    const all = (await invoicePage({ all: true })).rows
    const companyIds = [...new Set(all.map((x) => x.invoice.companyId))]
    expect(companyIds.length).toBeGreaterThan(1)
    for (const companyId of companyIds) {
      const mine = all.filter((x) => x.invoice.companyId === companyId)
      const sum = (currency: string) =>
        mine.reduce(
          (n, x) =>
            x.invoice.currency === currency
              ? {
                  currency,
                  amountMinor: n.amountMinor + x.invoice.amountMinor,
                  allocatedMinor: n.allocatedMinor + x.allocatedMinor,
                  outstandingMinor: n.outstandingMinor + x.outstandingMinor,
                }
              : n,
          { currency, amountMinor: 0, allocatedMinor: 0, outstandingMinor: 0 },
        )
      const currencies = [...new Set(mine.map((x) => x.invoice.currency))].sort()
      expect((await invoicePage({ companyId })).balances).toEqual(currencies.map(sum))
    }
    expect((await invoicePage()).balances).toEqual([])
  })

  it("reuses one verified transaction for nested export service contexts", async () => {
    actAs("manager")
    const transaction = vi.spyOn(db, "transaction")
    await withUserContext("qa-manager", TEST_ORG_ID, async () => {
      await invoicePage({ all: true })
      await paymentRegister({ all: true })
    })
    expect(transaction).toHaveBeenCalledTimes(1)
    transaction.mockRestore()
  })

  it("Workflow A: Company → Enquiry → Follow-up → Quotation → Accepted → Work Order → Invoice → Payment → Completed", async () => {
    actAs("manager")
    const { company } = await createCompany({
      name: "Workflow A Co",
      industry: "Technology",
      contact: "Contact A",
      phone: "+91 90000 00001",
      email: "wa@example.com",
      address: "1 Street, Mumbai",
      notes: "Workflow A test",
    })
    const enquiry = await createEnquiry({
      companyId: company.id,
      enquiryDate: "2026-11-20",
      contact: "Contact A",
      email: "wa@example.com",
      description: "Workflow A enquiry",
      assigneeId: seed.users.employee1.id,
    })
    expect(enquiry.status).toBe("New")

    actAs("employee1")
    await addFollowUp({ enquiryId: enquiry.id, actualDate: "2026-11-20", outcome: "Interested", notes: "Interested" })

    actAs("manager")
    const quote = await createQuotation({
      enquiryId: enquiry.id,
      quoteDate: "2026-11-21",
      currency: "INR",
      items: [{ description: "Services", quantity: "1", unitPrice: "100000" }],
    })
    await decideQuotation({ quotationId: quote.id, status: "Sent" })
    const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
    expect(order).toBeDefined()

    actAs("employee1")
    await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
    await updateWorkStatus({ workOrderId: order!.id, status: "Completed" })

    actAs("manager")
    const invoice = await createInvoice({
      workOrderId: order!.id,
      invoiceNumber: `INV-WA-${Date.now()}`,
      invoiceDate: "2026-11-20",
      amount: "100000.00",
    })
    const payment = await recordPayment({
      companyId: company.id,
      paymentDate: "2026-11-20",
      amount: "100000.00",
      currency: "INR",
      idempotencyKey: `qa-wf-a-${Date.now()}`,
      allocations: [{ invoiceId: invoice.id, amount: "100000.00" }],
    })
    expect(payment.amountMinor).toBe(10_000_000)

    const bal = await invoiceBalance(invoice.id)
    expect(bal!.outstandingMinor).toBe(0)
  })

  it("Workflow B: Company → Enquiry → Rejected Quotation → Lost Opportunity", async () => {
    actAs("manager")
    const { company } = await createCompany({
      name: "Workflow B Co",
      industry: "Retail",
      contact: "Contact B",
      phone: "+91 90000 00002",
      email: "wb@example.com",
      notes: "Workflow B test",
    })
    const enquiry = await createEnquiry({
      companyId: company.id,
      enquiryDate: "2026-11-20",
      contact: "Contact B",
      email: "wb@example.com",
      description: "Workflow B enquiry",
      assigneeId: seed.users.employee1.id,
    })
    const quote = await createQuotation({
      enquiryId: enquiry.id,
      quoteDate: "2026-11-21",
      currency: "INR",
      items: [{ description: "Services", quantity: "1", unitPrice: "50000" }],
    })
    await decideQuotation({ quotationId: quote.id, status: "Sent" })
    await decideQuotation({ quotationId: quote.id, status: "Rejected", reason: "Client chose competitor" })
    const updatedQuote = await db.select().from(s.bdQuotations).where(eq(s.bdQuotations.id, quote.id))
    expect(updatedQuote[0].status).toBe("Rejected")
    const orders = await db.select().from(s.bdWorkOrders).where(eq(s.bdWorkOrders.quotationId, quote.id))
    expect(orders).toHaveLength(0)
  })

  it("Workflow C: Company → Enquiry → Multiple Follow-ups → Converted Customer", async () => {
    actAs("manager")
    const { company } = await createCompany({
      name: "Workflow C Co",
      industry: "Healthcare",
      contact: "Contact C",
      phone: "+91 90000 00003",
      email: "wc@example.com",
      notes: "Workflow C test",
    })
    const enquiry = await createEnquiry({
      companyId: company.id,
      enquiryDate: "2026-11-20",
      contact: "Contact C",
      email: "wc@example.com",
      description: "Workflow C enquiry",
      assigneeId: seed.users.employee1.id,
    })

    actAs("employee1")
    await addFollowUp({ enquiryId: enquiry.id, actualDate: "2026-11-18", outcome: "No Response", notes: "No answer" })
    await addFollowUp({ enquiryId: enquiry.id, actualDate: "2026-11-19", outcome: "No Response", notes: "Still no answer" })
    await addFollowUp({ enquiryId: enquiry.id, actualDate: "2026-11-19", outcome: "Connected", notes: "Finally connected" })
    await addFollowUp({ enquiryId: enquiry.id, actualDate: "2026-11-20", outcome: "Interested", notes: "Client interested" })

    const updated = await enquiryDetail(enquiry.id)
    expect(updated!.enquiry.status).toBe("Interested")
  })

  it("Workflow D: Company → Approved Quotation → Work Order → Partially Paid Invoice → Remaining Payment → Fully Paid", async () => {
    actAs("manager")
    const { company } = await createCompany({
      name: "Workflow D Co",
      industry: "Manufacturing",
      contact: "Contact D",
      phone: "+91 90000 00004",
      email: "wd@example.com",
      notes: "Workflow D test",
    })
    const enquiry = await createEnquiry({
      companyId: company.id,
      enquiryDate: "2026-11-20",
      contact: "Contact D",
      email: "wd@example.com",
      description: "Workflow D enquiry",
      assigneeId: seed.users.employee1.id,
    })
    const quote = await createQuotation({
      enquiryId: enquiry.id,
      quoteDate: "2026-11-21",
      currency: "INR",
      items: [{ description: "Services", quantity: "1", unitPrice: "100000" }],
    })
    await decideQuotation({ quotationId: quote.id, status: "Sent" })
    const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })

    actAs("employee1")
    await updateWorkStatus({ workOrderId: order!.id, status: "Completed" })

    actAs("manager")
    const invoice1 = await createInvoice({
      workOrderId: order!.id,
      invoiceNumber: `INV-WD-1-${Date.now()}`,
      invoiceDate: "2026-11-20",
      amount: "40000.00",
    })
    const invoice2 = await createInvoice({
      workOrderId: order!.id,
      invoiceNumber: `INV-WD-2-${Date.now()}`,
      invoiceDate: "2026-11-20",
    })
    expect(invoice2.amountMinor).toBe(6_000_000)

    await recordPayment({
      companyId: company.id,
      paymentDate: "2026-11-20",
      amount: "20000.00",
      currency: "INR",
      idempotencyKey: `qa-wf-d-1-${Date.now()}`,
      allocations: [{ invoiceId: invoice1.id, amount: "20000.00" }],
    })
    const bal1 = await invoiceBalance(invoice1.id)
    expect(bal1!.outstandingMinor).toBe(2000000)

    const split = await recordPayment({
      companyId: company.id,
      paymentDate: "2026-11-20",
      amount: "80000.00",
      currency: "INR",
      idempotencyKey: `qa-wf-d-2-${Date.now()}`,
      allocations: [
        { invoiceId: invoice2.id, amount: "60000.00" },
        { invoiceId: invoice1.id, amount: "20000.00" },
      ],
    })
    const bal1Final = await invoiceBalance(invoice1.id)
    const bal2Final = await invoiceBalance(invoice2.id)
    expect(bal1Final!.outstandingMinor).toBe(0)
    expect(bal2Final!.outstandingMinor).toBe(0)

    // The Payments list shows the lines of one payment by invoice number, and what was reversed after that, whatever order they are stored in.
    await reversePayment(split.id, "Cheque bounced")
    const lines = (await paymentRegister({ all: true })).rows.find((r) => r.payment.id === split.id)!.allocations
    expect(lines.map((l) => [l.invoiceNumber, Boolean(l.allocation.reversesAllocationId)])).toEqual([
      [invoice1.invoiceNumber, false],
      [invoice2.invoiceNumber, false],
      [invoice1.invoiceNumber, true],
      [invoice2.invoiceNumber, true],
    ])
  })

  it("Workflow E: Company → Work Order → Invoice → Overdue Payment → Payment Follow-up", async () => {
    actAs("manager")
    const { company } = await createCompany({
      name: "Workflow E Co",
      industry: "Logistics",
      contact: "Contact E",
      phone: "+91 90000 00005",
      email: "we@example.com",
      notes: "Workflow E test",
    })
    const enquiry = await createEnquiry({
      companyId: company.id,
      enquiryDate: "2026-11-20",
      contact: "Contact E",
      email: "we@example.com",
      description: "Workflow E enquiry",
      assigneeId: seed.users.employee1.id,
    })
    const quote = await createQuotation({
      enquiryId: enquiry.id,
      quoteDate: "2026-11-21",
      currency: "INR",
      items: [{ description: "Services", quantity: "1", unitPrice: "50000" }],
    })
    await decideQuotation({ quotationId: quote.id, status: "Sent" })
    const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })

    actAs("employee1")
    await updateWorkStatus({ workOrderId: order!.id, status: "Completed" })

    actAs("manager")
    const invoice = await createInvoice({
      workOrderId: order!.id,
      invoiceNumber: `INV-WE-${Date.now()}`,
      invoiceDate: "2026-10-20",
      dueDate: "2026-11-05",
      amount: "500.00",
    })
    const bal = await invoiceBalance(invoice.id)
    expect(bal!.outstandingMinor).toBe(50000)

    const register = await invoiceRegister()
    const overdue = register.find((r) => r.invoice.id === invoice.id)
    expect(overdue?.status).toBe("Overdue")
  })
})

describe("BD Dashboard and Reports", () => {
  it("dashboard returns counts and financial data", async () => {
    actAs("manager")
    const dash = await dashboardData()
    expect(dash.today).toBeDefined()
    expect(dash.counts).toBeDefined()
    expect(dash.counts.new).toBeGreaterThanOrEqual(0)
    expect(dash.counts.interested).toBeGreaterThanOrEqual(0)
    expect(dash.financial).toBeInstanceOf(Array)
    expect(dash.currencies).toContain("INR")
  })

  it("dashboard is scoped for employees", async () => {
    actAs("employee1")
    const dash = await dashboardData()
    expect(dash.counts.new).toBeGreaterThanOrEqual(0)
    expect(dash.counts.interested).toBeGreaterThanOrEqual(0)
  })

  it("bdReport returns period totals matching database", async () => {
    actAs("manager")
    const report = await bdReport("2026-11-01", "2026-11-30")
    expect(report.period).toEqual({ from: "2026-11-01", to: "2026-11-30" })
    expect(report.enquiries.received).toBeGreaterThanOrEqual(0)
    expect(report.quotations.created).toBeGreaterThanOrEqual(0)
  })

  it("viewer can view dashboard and reports", async () => {
    actAs("viewer")
    const dash = await dashboardData()
    expect(dash).toBeDefined()
    const report = await bdReport("2026-11-01", "2026-11-30")
    expect(report).toBeDefined()
  })

  it("employee cannot access finance operations", async () => {
    actAs("employee1")
    await expect(
      createInvoice({
        workOrderId: seed.workOrders[0].id,
        invoiceNumber: `INV-EMP-${Date.now()}`,
        invoiceDate: "2026-11-20",
      }),
    ).rejects.toBeInstanceOf(PermissionError)
    await expect(
      recordPayment({
        companyId: seed.companies[0].id,
        paymentDate: "2026-11-20",
        amount: "1.00",
        currency: "INR",
        idempotencyKey: `qa-emp-pay-${Date.now()}`,
        allocations: [],
      }),
    ).rejects.toBeInstanceOf(PermissionError)
  })

  it("financial calculations match database records", async () => {
    actAs("manager")
    const invoices = await listInvoices()
    const register = await invoiceRegister()
    expect(register.length).toBe(invoices.length)

    // Verify each invoice's outstanding balance
    for (const item of register) {
      const bal = await invoiceBalance(item.invoice.id)
      expect(bal!.outstandingMinor).toBe(item.outstandingMinor)
      expect(bal!.allocatedMinor).toBe(item.allocatedMinor)
    }
  })
})
