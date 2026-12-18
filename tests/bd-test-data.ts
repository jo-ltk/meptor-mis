/**
 * Comprehensive synthetic test data for Business Development & Finance QA.
 * All data is fictional - no real customer information.
 *
 * Scenarios covered:
 * - New prospects, Interested customers, Follow-up required
 * - Converted enquiries, Lost opportunities
 * - Pending/Accepted/Rejected/Expired quotations
 * - Work in progress, Completed work orders
 * - Unpaid/Partially paid/Fully paid/Overdue invoices
 * - Payment reversals
 */

import { eq } from "drizzle-orm"
import type { Db } from "@/db"
import { TEST_ORG_ID } from "./helpers/tenant-fixture"
import * as s from "@/db/schema"
import { FOLLOW_UP_OUTCOMES, type FollowUpOutcome } from "@/lib/business-development/rules"

const TODAY = "2026-11-20"

const COMPANY_NAMES = [
  "Acme Manufacturing Pvt Ltd",
  "BrightStar Solutions",
  "Capital Edge Advisors",
  "Delta Systems Inc",
  "Evergreen Logistics",
  "First Choice Retail",
  "Global Trade Partners",
  "Harbor Freight Co",
  "Ironclad Security",
  "Jasmine Hotels",
  "Keystone Construction",
  "Lumina Technologies",
  "Meridian Financial Services",
  "Nebula Design Studio",
  "Omega Logistics",
  "Pinnacle Consulting",
  "Quantum Computing Labs",
  "Rising Sun Exports",
  "Sterling Healthcare",
  "Titan Engineering",
  "Urban Transit Solutions",
  "Vanguard Imports",
  "Wave Technologies",
  "Zenith Corp",
  "AlphaBolt Industries",
  "BlueWave Shipping",
  "Crestline Foods",
  "DeepWell Drilling",
  "Elite Facilities Mgmt",
  "Fairmont Textiles",
  "GearBox Automotive",
  "Horizon Events",
  "Infinity Retail",
  "Junction Railways",
  "Krypton Electronics",
  "Lotus Hospitality",
  "Metro Transit Authority",
  "NorthStar Pharma",
  "Oceanic Fisheries",
  "Prime Steel Works",
  "Quicksilver Courier",
  "RedLine Communications",
  "Silverpeak Mining",
  "Thunderbird Aviation",
  "United Packers",
  "Velvet Hospitality",
  "Windsor Estates",
  "Xpress Logistics",
  "YellowBridge Trading",
  "Zenith Solutions Ltd",
]

const INDUSTRIES = [
  "Manufacturing",
  "Technology",
  "Financial Services",
  "Logistics",
  "Healthcare",
  "Construction",
  "Retail",
  "Hospitality",
  "Education",
  "Real Estate",
]

const CITIES = ["Mumbai", "Delhi", "Bangalore", "Chennai", "Hyderabad", "Pune", "Kolkata", "Ahmedabad"]

export type SeedData = {
  companies: (typeof s.bdCompanies.$inferSelect)[]
  enquiries: (typeof s.bdEnquiries.$inferSelect)[]
  quotations: (typeof s.bdQuotations.$inferSelect)[]
  workOrders: (typeof s.bdWorkOrders.$inferSelect)[]
  invoices: (typeof s.bdInvoices.$inferSelect)[]
  payments: (typeof s.bdPayments.$inferSelect)[]
  users: {
    admin: typeof s.user.$inferSelect
    manager: typeof s.user.$inferSelect
    employee1: typeof s.user.$inferSelect
    employee2: typeof s.user.$inferSelect
    viewer: typeof s.user.$inferSelect
  }
}

const WORK_STATUSES_LIST = ["Not Started", "In Progress", "On Hold", "Completed", "Cancelled"]
const INVOICE_STATUSES_LIST = ["Issued", "Issued", "Issued", "Partially paid", "Partially paid", "Paid", "Overdue"]

function addDays(isoDay: string, days: number): string {
  const d = new Date(`${isoDay}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export async function seedComprehensiveData(tx: Db): Promise<SeedData> {
  // ── Users ──
  const ensureUser = async (id: string, name: string, email: string, role: string) => {
    const [existing] = await tx.select().from(s.user).where(eq(s.user.id, id))
    if (existing) return existing
    const [created] = await tx.insert(s.user).values({ id, name, email, role }).returning()
    return created
  }
  const users = {
    admin: await ensureUser("qa-admin", "QA Admin", "qa-admin@example.com", "admin"),
    manager: await ensureUser("qa-manager", "QA Manager", "qa-manager@example.com", "manager"),
    employee1: await ensureUser("qa-emp1", "QA Employee 1", "qa-emp1@example.com", "employee"),
    employee2: await ensureUser("qa-emp2", "QA Employee 2", "qa-emp2@example.com", "employee"),
    viewer: await ensureUser("qa-viewer", "QA Viewer", "qa-viewer@example.com", "viewer"),
  }

  // ── 50 Companies ──
  const companies: (typeof s.bdCompanies.$inferSelect)[] = []
  for (let i = 0; i < 50; i++) {
    const name = COMPANY_NAMES[i]
    const city = CITIES[i % CITIES.length]
    const [company] = await tx
      .insert(s.bdCompanies)
      .values({
        organisationId: TEST_ORG_ID,
        name,
        industry: INDUSTRIES[i % INDUSTRIES.length],
        contact: `Contact Person ${i + 1}`,
        phone: `+91 9${String(100000000 + i).padStart(9, "0")}`,
        email: `contact${i + 1}@${name.toLowerCase().replace(/\s/g, "")}.com`,
        address: `${i + 1} Main Street, ${city}`,
        notes: `Synthetic test company ${i + 1} for QA.`,
        createdBy: users.admin.id,
      })
      .returning()
    companies.push(company)
  }

  // ── 50 Enquiries (mix of statuses and assignees) ──
  const enquiryStatuses = Array.from({ length: 20 }, () => "Interested").concat([
    "New",
    "New",
    "Follow-up Required",
    "Follow-up Required",
    "Interested",
    "Quoted",
    "Work Confirmed",
    "Not Interested",
    "Closed - No Response",
    "New",
    "Follow-up Required",
    "Interested",
    "Not Interested",
    "Closed - No Response",
    "Quoted",
    "New",
    "Follow-up Required",
    "Interested",
    "Not Interested",
    "Closed - No Response",
    "New",
    "Interested",
    "Quoted",
    "Work Confirmed",
    "Closed - No Response",
    "New",
    "Follow-up Required",
    "Not Interested",
    "Interested",
    "Closed - No Response",
  ])
  const enquiries: (typeof s.bdEnquiries.$inferSelect)[] = []
  for (let i = 0; i < 50; i++) {
    const company = companies[i]
    const status = enquiryStatuses[i]
    const assignee = i % 2 === 0 ? users.employee1.id : users.employee2.id
    const [enquiry] = await tx
      .insert(s.bdEnquiries)
      .values({
        organisationId: TEST_ORG_ID,
        companyId: company.id,
        contact: `Contact ${i + 1}`,
        phone: `+91 8${String(100000000 + i).padStart(9, "0")}`,
        email: `enquiry${i + 1}@example.com`,
        enquiryDate: addDays(TODAY, -(i % 61)),
        serviceTypeId: 1,
        description: `Synthetic enquiry ${i + 1} for ${company.name}`,
        assigneeId: assignee,
        priority: ["low", "normal", "high"][i % 3],
        status,
        notes: `Synthetic notes for enquiry ${i + 1}.`,
        createdBy: users.admin.id,
      })
      .returning()
    enquiries.push(enquiry)
  }

  // ── Follow-ups for enquiries ──
  for (let i = 0; i < 30; i++) {
    const enquiry = enquiries[i]
    const outcome: FollowUpOutcome = FOLLOW_UP_OUTCOMES[i % FOLLOW_UP_OUTCOMES.length]
    const attemptNo = (i % 3) + 1
    await tx.insert(s.bdFollowUps).values({
      organisationId: TEST_ORG_ID,
      enquiryId: enquiry.id,
      attemptNumber: attemptNo,
      scheduledDate: addDays(TODAY, -(i % 31)),
      actualDate: addDays(TODAY, -(i % 31)),
      outcome,
      notes: `Follow-up ${attemptNo} for enquiry ${enquiry.id}`,
      nextAction: outcome === "Callback Requested" ? "Call back next week" : null,
      performedBy: users.employee1.id,
    })
    // Follow-up tasks
    await tx.insert(s.bdFollowUpTasks).values({
      organisationId: TEST_ORG_ID,
      enquiryId: enquiry.id,
      scheduledDate: addDays(TODAY, (i % 14) + 1),
      nextAction: "Review status",
      status: i % 2 === 0 ? "Pending" : "Completed",
      createdBy: users.employee1.id,
    })
  }

  // ── 30 Quotations (mix of statuses) ──
  const quotationStatuses = [
    ...Array.from({ length: 20 }, () => "Accepted"),
    "Draft",
    "Draft",
    "Sent",
    "Sent",
    "Rejected",
    "Rejected",
    "Expired",
    "Expired",
    "Draft",
    "Sent",
  ]
  const quotations: (typeof s.bdQuotations.$inferSelect)[] = []
  for (let i = 0; i < 30; i++) {
    const enquiry = enquiries[i]
    const status = quotationStatuses[i]
    const subtotal = 100000 + i * 1000
    const discount = (i % 3) * 1000
    const taxRateBp = 500
    const tax = Math.floor(((subtotal - discount) * taxRateBp) / 10000)
    const total = subtotal - discount + tax
    const [quote] = await tx
      .insert(s.bdQuotations)
      .values({
        organisationId: TEST_ORG_ID,
        quoteNumber: `QT-2026-${String(i + 1).padStart(4, "0")}`,
        companyId: enquiry.companyId,
        enquiryId: enquiry.id,
        serviceTypeId: 1,
        quoteDate: addDays(TODAY, -(i % 46)),
        validUntil: addDays(TODAY, 30),
        description: `Quotation ${i + 1} for ${enquiry.description}`,
        amountMinor: total,
        subtotalMinor: subtotal,
        discountMinor: discount,
        taxMinor: tax,
        currency: "INR",
        status,
        createdBy: users.admin.id,
      })
      .returning()
    quotations.push(quote)

    // Quotation items (1-3 per quote)
    await tx.insert(s.bdQuotationItems).values({
      organisationId: TEST_ORG_ID,
      quotationId: quote.id,
      lineNo: 1,
      description: `Item 1 for quotation ${i + 1}`,
      quantityMilli: 1000,
      unitPriceMinor: subtotal,
      discountMinor: discount,
      taxRateBp,
      grossMinor: subtotal,
      taxMinor: tax,
      totalMinor: total,
    })
  }
  // ── 20 Work Orders, each from one of the first 20 accepted quotations ──
  const acceptedQuotes = quotations.filter((q) => q.status === "Accepted")
  const workOrders: (typeof s.bdWorkOrders.$inferSelect)[] = []
  for (let i = 0; i < 20; i++) {
    const quote = acceptedQuotes[i]
    const status = WORK_STATUSES_LIST[i % WORK_STATUSES_LIST.length]
    const [work] = await tx
      .insert(s.bdWorkOrders)
      .values({
        organisationId: TEST_ORG_ID,
        orderNumber: `WO-2026-${String(i + 1).padStart(4, "0")}`,
        companyId: quote.companyId,
        enquiryId: quote.enquiryId,
        quotationId: quote.id,
        description: `Work order ${i + 1} for ${enquiries[i].description}`,
        agreedAmountMinor: quote.amountMinor,
        currency: quote.currency,
        startDate: addDays(TODAY, -(i % 31)),
        expectedEndDate: addDays(TODAY, 30),
        actualEndDate: status === "Completed" ? addDays(TODAY, -1) : null,
        assigneeId: i % 2 === 0 ? users.employee1.id : users.employee2.id,
        status,
        createdBy: users.admin.id,
      })
      .returning()
    workOrders.push(work)
  }

  // ── 20 Invoices (mix of statuses) ──
  const invoices: (typeof s.bdInvoices.$inferSelect)[] = []
  for (let i = 0; i < 20; i++) {
    const work = workOrders[i]
    const status = INVOICE_STATUSES_LIST[i % INVOICE_STATUSES_LIST.length]
    const [invoice] = await tx
      .insert(s.bdInvoices)
      .values({
        organisationId: TEST_ORG_ID,
        invoiceNumber: `INV-2026-${String(i + 1).padStart(4, "0")}`,
        companyId: work.companyId,
        workOrderId: work.id,
        invoiceDate: addDays(TODAY, -(i % 46)),
        dueDate: addDays(TODAY, 30),
        amountMinor: Math.floor(work.agreedAmountMinor / 2),
        currency: work.currency,
        status,
        createdBy: users.admin.id,
      })
      .returning()
    invoices.push(invoice)
  }

  // ── 19 payments plus one reversal, for 20 payment records total ──
  const payments: (typeof s.bdPayments.$inferSelect)[] = []
  const originalAllocations: (typeof s.bdPaymentAllocations.$inferSelect)[] = []
  for (let i = 0; i < 19; i++) {
    const invoice = invoices[i]
    const amount = 10000 + i * 100
    const [payment] = await tx
      .insert(s.bdPayments)
      .values({
        organisationId: TEST_ORG_ID,
        companyId: invoice.companyId,
        paymentDate: addDays(TODAY, -(i % 31)),
        amountMinor: amount,
        currency: "INR",
        method: ["Bank Transfer", "Cheque", "UPI", "NEFT"][i % 4],
        reference: `REF-2026-${String(i + 1).padStart(4, "0")}`,
        notes: `Synthetic payment ${i + 1}`,
        idempotencyKey: `qa-pay-${i + 1}`,
        recordedBy: users.admin.id,
      })
      .returning()
    payments.push(payment)

    // Allocate to invoice (partial or full)
    const allocAmount = Math.min(amount, invoice.amountMinor)
    if (allocAmount > 0) {
      const [allocation] = await tx
        .insert(s.bdPaymentAllocations)
        .values({
          organisationId: TEST_ORG_ID,
          paymentId: payment.id,
          invoiceId: invoice.id,
          amountMinor: allocAmount,
          allocatedAt: new Date(),
          createdBy: users.admin.id,
        })
        .returning()
      originalAllocations.push(allocation)
    }
  }

  // ── One reversal scenario ──
  if (payments.length > 0 && invoices.length > 0) {
    const revPayment = payments[0]
    const [reversal] = await tx
      .insert(s.bdPayments)
      .values({
        organisationId: TEST_ORG_ID,
        companyId: revPayment.companyId,
        paymentDate: TODAY,
        amountMinor: revPayment.amountMinor,
        currency: revPayment.currency,
        method: "Bank Transfer",
        reference: `REV-${revPayment.reference}`,
        notes: "Payment reversal - cheque bounced",
        idempotencyKey: `qa-rev-${revPayment.id}`,
        reversesPaymentId: revPayment.id,
        recordedBy: users.admin.id,
      })
      .returning()

    const origAlloc = originalAllocations[0]
    await tx.insert(s.bdPaymentAllocations).values({
      organisationId: TEST_ORG_ID,
      paymentId: revPayment.id,
      invoiceId: invoices[0].id,
      amountMinor: origAlloc.amountMinor,
      allocatedAt: new Date(),
      reversesAllocationId: origAlloc.id,
      createdBy: users.admin.id,
    })
    payments.push(reversal)
  }

  return { companies, enquiries, quotations, workOrders, invoices, payments, users }
}
