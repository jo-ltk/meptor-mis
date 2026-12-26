/**
 * BD archive (soft delete, migration 0056) + companies enquiries-count regression.
 * PGlite in-memory; no production data.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "arch-admin", name: "Admin", email: "arch-admin@example.com", role: "admin" } },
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
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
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
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"
import {
  allocatePayment,
  archiveBdRecord,
  bdArchiveSchemaReady,
  deleteArchivedBdRecord,
  listArchivedBdRecords,
  restoreBdRecord,
  bdReport,
  companyDetail,
  companyPage,
  createCompany,
  createEnquiry,
  createInvoice,
  createQuotation,
  dashboardData,
  decideQuotation,
  invoiceDetail,
  invoicePage,
  listCompanies,
  listEnquiries,
  listInvoices,
  listQuotes,
  listWork,
  paymentRegister,
  recordPayment,
  reversePayment,
  unallocatedPayments,
  updateCompany,
  updateWorkStatus,
} from "@/lib/business-development/service"
import { PermissionError } from "@/lib/session"
import { resetArchiveSchemaCacheForTests } from "@/lib/business-development/shared"

let client: PGlite
let db: Db
const actAs = (role: string) => (authState.currentUser = { id: `arch-${role}`, name: role, email: `arch-${role}@example.com`, role })

/** Full QA chain: company -> 2 enquiries -> quote -> work -> invoice -> payment allocated in full. */
async function makeChain(name: string) {
  actAs("admin")
  const { company } = await createCompany({ name })
  const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: "2026-12-01", description: "QA enquiry" })
  await createEnquiry({ companyId: company.id, enquiryDate: "2026-12-02", description: "Second enquiry" })
  const quote = await createQuotation({
    enquiryId: enquiry.id,
    quoteDate: "2026-12-03",
    validUntil: "2027-01-31",
    currency: "INR",
    items: [{ description: "QA service", quantity: "1", unitPrice: "10000" }],
  })
  await decideQuotation({ quotationId: quote.id, status: "Sent" })
  const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
  await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
  const invoice = await createInvoice({
    workOrderId: order!.id,
    invoiceNumber: `INV-${name}`,
    invoiceDate: "2026-12-05",
    amount: "10000",
  })
  const payment = await recordPayment({
    companyId: company.id,
    paymentDate: "2026-12-06",
    amount: "10000",
    currency: "INR",
    idempotencyKey: `pay-${name}`,
    allocations: [{ invoiceId: invoice.id, amount: "10000" }],
  })
  return { company, enquiry, quote, order: order!, invoice, payment }
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  for (const role of ["admin", "manager", "employee", "viewer"])
    await ensureTestUserWithOrg(db, { id: `arch-${role}`, name: role, email: `arch-${role}@example.com`, role })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("BD archive", () => {
  it("companies list enquiries count is the real count, not 0", async () => {
    const chain = await makeChain("CountCo")
    actAs("admin")
    const page = await companyPage({ search: "CountCo" })
    expect(page.rows).toHaveLength(1)
    expect(page.rows[0].enquiries).toBe(2)
    // Invoice register allocated total (same unqualified-id subquery bug) is real too.
    const invoices = await invoicePage({})
    const row = invoices.rows.find((r) => r.invoice.id === chain.invoice.id)
    expect(row?.allocatedMinor).toBe(1_000_000)
    expect(row?.outstandingMinor).toBe(0)
    expect(row?.status).toBe("Paid")
  })

  it("only admin (records:archive) can archive; manager is refused", async () => {
    const { company } = await makeChain("PermCo")
    actAs("manager")
    await expect(archiveBdRecord({ kind: "company", id: company.id, reason: "QA cleanup" })).rejects.toBeInstanceOf(PermissionError)
    actAs("viewer")
    await expect(archiveBdRecord({ kind: "company", id: company.id, reason: "QA cleanup" })).rejects.toBeInstanceOf(PermissionError)
  })

  it("archiving a company cascades the whole chain out of lists, totals and reports", async () => {
    const chain = await makeChain("CascadeCo")
    actAs("admin")
    const before = await dashboardData()
    const result = await archiveBdRecord({ kind: "company", id: chain.company.id, reason: "QA test record" })
    expect(result.archived).toEqual({ companies: 1, enquiries: 2, quotations: 1, workOrders: 1, invoices: 1, payments: 1 })

    expect(await listCompanies("CascadeCo")).toHaveLength(0)
    expect((await companyPage({ search: "CascadeCo" })).total).toBe(0)
    expect(await listEnquiries("CascadeCo")).toHaveLength(0)
    expect((await listQuotes()).some((r) => r.quote.id === chain.quote.id)).toBe(false)
    expect((await listWork()).some((r) => r.work.id === chain.order.id)).toBe(false)
    expect((await listInvoices()).some((r) => r.invoice.id === chain.invoice.id)).toBe(false)
    expect((await paymentRegister({})).rows.some((r) => r.payment.id === chain.payment.id)).toBe(false)
    expect((await unallocatedPayments({})).rows.some((r) => r.payment.id === chain.payment.id)).toBe(false)

    const after = await dashboardData()
    expect(after.counts.quotesAccepted).toBe(before.counts.quotesAccepted - 1)
    expect(after.counts.workInProgress).toBe(before.counts.workInProgress - 1)
    const report = await bdReport("2026-12-01", "2026-12-31")
    const inr = report.finance.find((f) => f.currency === "INR")!
    // CountCo + PermCo chains remain; CascadeCo contributes nothing.
    expect(inr.invoicedMinor).toBe(2_000_000)
    expect(inr.paymentsReceivedMinor).toBe(2_000_000)

    // Detail still opens by URL, marked archived, and cannot be changed or re-archived.
    const detail = await companyDetail(chain.company.id)
    expect(detail?.archive.archivedAt).toBeTruthy()
    expect(detail?.archive.archiveReason).toBe("QA test record")
    expect(detail?.enquiries).toHaveLength(0)
    await expect(updateCompany({ companyId: chain.company.id, name: "Renamed" })).rejects.toThrow(/archived/i)
    await expect(archiveBdRecord({ kind: "company", id: chain.company.id, reason: "again" })).rejects.toThrow(/already archived/i)

    // Audit log records the cascade.
    const logs = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, chain.company.id))
    const entry = logs.find((l) => l.action === "bd.company.archive")
    expect(entry).toBeTruthy()
    expect((entry!.details as { cascade: unknown }).cascade).toEqual(result.archived)
  })

  it("archiving an enquiry cascades quote/work/invoices but keeps company payments", async () => {
    const chain = await makeChain("EnquiryCo")
    actAs("admin")
    const result = await archiveBdRecord({ kind: "enquiry", id: chain.enquiry.id, reason: "QA enquiry" })
    expect(result.archived).toMatchObject({ enquiries: 1, quotations: 1, workOrders: 1, invoices: 1, payments: 0 })
    expect(await listCompanies("EnquiryCo")).toHaveLength(1)
    const page = await companyPage({ search: "EnquiryCo" })
    expect(page.rows[0].enquiries).toBe(1) // second enquiry still active
    // Payment stays in the register, now unapplied (its invoice is archived).
    const register = await paymentRegister({})
    const row = register.rows.find((r) => r.payment.id === chain.payment.id)
    expect(row?.allocatedMinor).toBe(0)
    expect(row?.unallocatedMinor).toBe(1_000_000)
  })

  it("archiving a payment removes its allocations from invoice balances; reversal still works on active payments", async () => {
    const chain = await makeChain("PaymentCo")
    actAs("admin")
    expect((await invoiceDetail(chain.invoice.id))?.outstandingMinor).toBe(0)
    await archiveBdRecord({ kind: "payment", id: chain.payment.id, reason: "QA payment" })
    expect((await invoiceDetail(chain.invoice.id))?.outstandingMinor).toBe(1_000_000)
    await expect(reversePayment(chain.payment.id, "too late")).rejects.toThrow(/archived/i)

    const other = await makeChain("ReverseCo")
    const reversal = await reversePayment(other.payment.id, "entered twice")
    expect(reversal.reversesPaymentId).toBe(other.payment.id)
    // Archiving the original archives its reversal row too.
    const result = await archiveBdRecord({ kind: "payment", id: other.payment.id, reason: "QA cleanup" })
    expect(result.archived.payments).toBe(2)
  })

  it("archiving an invoice alone leaves the payment unapplied", async () => {
    const chain = await makeChain("InvoiceCo")
    actAs("admin")
    await archiveBdRecord({ kind: "invoice", id: chain.invoice.id, reason: "QA invoice" })
    expect((await listInvoices()).some((r) => r.invoice.id === chain.invoice.id)).toBe(false)
    const row = (await paymentRegister({})).rows.find((r) => r.payment.id === chain.payment.id)
    expect(row?.unallocatedMinor).toBe(1_000_000)
  })

  it("archived BD records are listed for admins (not reversal rows) and paged by keyset", async () => {
    const chain = await makeChain("ListCo")
    actAs("admin")
    await archiveBdRecord({ kind: "company", id: chain.company.id, reason: "QA list" })
    const page = await listArchivedBdRecords()
    expect(page.schemaReady).toBe(true)
    const mine = page.rows.filter((r) => r.title === "ListCo" || r.detail?.includes("ListCo") || r.title === chain.quote.quoteNumber)
    expect(mine.map((r) => r.kind).sort()).toEqual(["company", "enquiry", "enquiry", "invoice", "payment", "quotation", "workOrder"])
    expect(page.rows.every((r) => r.archivedAt && r.id)).toBe(true)
    // Newest archive first.
    const times = page.rows.map((r) => Date.parse(r.archivedAt))
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    actAs("manager")
    await expect(listArchivedBdRecords()).rejects.toBeInstanceOf(PermissionError)
  })

  it("restoring a company brings back the chain archived with it, with audit; managers are refused", async () => {
    const chain = await makeChain("RestoreCo")
    actAs("admin")
    // Archived separately first: stays archived when the company comes back.
    await archiveBdRecord({ kind: "invoice", id: chain.invoice.id, reason: "wrong invoice" })
    await new Promise((r) => setTimeout(r, 5))
    await archiveBdRecord({ kind: "company", id: chain.company.id, reason: "QA restore" })
    expect(await listCompanies("RestoreCo")).toHaveLength(0)

    actAs("manager")
    await expect(restoreBdRecord({ kind: "company", id: chain.company.id })).rejects.toBeInstanceOf(PermissionError)
    actAs("admin")
    // The separately archived invoice cannot come back while its company is archived separately.
    await expect(restoreBdRecord({ kind: "invoice", id: chain.invoice.id })).rejects.toThrow(
      /archived separately.*Restore the company first/,
    )
    // But a cascade child offered in the Archived tab restores from the highest same-action ancestor.
    const result = await restoreBdRecord({ kind: "quotation", id: chain.quote.id })
    expect(result.kind).toBe("company")
    expect(result.id).toBe(chain.company.id)
    expect(result.restored).toEqual({ companies: 1, enquiries: 2, quotations: 1, workOrders: 1, invoices: 0, payments: 1 })
    expect(await listCompanies("RestoreCo")).toHaveLength(1)
    expect((await listQuotes()).some((r) => r.quote.id === chain.quote.id)).toBe(true)
    expect((await listWork()).some((r) => r.work.id === chain.order.id)).toBe(true)
    expect((await listInvoices()).some((r) => r.invoice.id === chain.invoice.id)).toBe(false)
    expect((await companyDetail(chain.company.id))?.archive.archivedAt).toBeNull()
    await updateCompany({ companyId: chain.company.id, name: "RestoreCo" }) // editable again

    // The separately archived invoice can now be restored on its own.
    await restoreBdRecord({ kind: "invoice", id: chain.invoice.id })
    expect((await listInvoices()).some((r) => r.invoice.id === chain.invoice.id)).toBe(true)
    await expect(restoreBdRecord({ kind: "invoice", id: chain.invoice.id })).rejects.toThrow(/not archived/)

    const logs = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, chain.company.id))
    const entry = logs.find((l) => l.action === "bd.company.restore")
    expect((entry!.details as { cascade: unknown }).cascade).toEqual(result.restored)
  })

  it("TEST9: explicit company restore brings back children archived separately at other times", async () => {
    const chain = await makeChain("Test9Co")
    actAs("admin")
    // Children archived first, in separate actions at different times (the production shape):
    // archiving the company afterwards leaves their earlier archived_at untouched.
    await archiveBdRecord({ kind: "invoice", id: chain.invoice.id, reason: "wrong invoice" })
    await new Promise((r) => setTimeout(r, 5))
    await archiveBdRecord({ kind: "payment", id: chain.payment.id, reason: "wrong payment" })
    await new Promise((r) => setTimeout(r, 5))
    await archiveBdRecord({ kind: "company", id: chain.company.id, reason: "QA test9" })
    expect(await listCompanies("Test9Co")).toHaveLength(0)
    // A child still cannot jump over its separately archived parent.
    await expect(restoreBdRecord({ kind: "invoice", id: chain.invoice.id })).rejects.toThrow(
      /archived separately.*Restore the company first/,
    )
    await expect(restoreBdRecord({ kind: "enquiry", id: chain.enquiry.id })).resolves.toMatchObject({ kind: "company" })
    // (that enquiry was in the company cascade, so it restored the company chain — re-archive to
    // prove the explicit company restore on its own)
    await archiveBdRecord({ kind: "invoice", id: chain.invoice.id, reason: "wrong again" }).catch(() => undefined)
    await archiveBdRecord({ kind: "company", id: chain.company.id, reason: "QA test9 again" })
    const result = await restoreBdRecord({ kind: "company", id: chain.company.id })
    expect(result.restored).toEqual({ companies: 1, enquiries: 2, quotations: 1, workOrders: 1, invoices: 1, payments: 1 })
    expect(await listCompanies("Test9Co")).toHaveLength(1)
    expect((await listEnquiries("Test9Co")).length).toBeGreaterThan(0)
    expect((await listQuotes()).some((r) => r.quote.id === chain.quote.id)).toBe(true)
    expect((await listWork()).some((r) => r.work.id === chain.order.id)).toBe(true)
    expect((await listInvoices()).some((r) => r.invoice.id === chain.invoice.id)).toBe(true)
    expect((await paymentRegister({})).rows.some((r) => r.payment.id === chain.payment.id)).toBe(true)
  })

  it("explicit enquiry restore brings back its whole chain, including an earlier-archived invoice", async () => {
    const chain = await makeChain("EnquiryRestoreCo")
    actAs("admin")
    await archiveBdRecord({ kind: "invoice", id: chain.invoice.id, reason: "wrong invoice" })
    await new Promise((r) => setTimeout(r, 5))
    await archiveBdRecord({ kind: "enquiry", id: chain.enquiry.id, reason: "QA enquiry" })
    const result = await restoreBdRecord({ kind: "enquiry", id: chain.enquiry.id })
    expect(result.restored).toMatchObject({ enquiries: 1, quotations: 1, workOrders: 1, invoices: 1, payments: 0 })
    expect((await listInvoices()).some((r) => r.invoice.id === chain.invoice.id)).toBe(true)
  })

  it("restoring a payment brings back its reversal; a reversal row cannot be restored alone", async () => {
    const chain = await makeChain("RestorePayCo")
    actAs("admin")
    const reversal = await reversePayment(chain.payment.id, "entered twice")
    await archiveBdRecord({ kind: "payment", id: chain.payment.id, reason: "QA payment" })
    await expect(restoreBdRecord({ kind: "payment", id: reversal.id })).rejects.toThrow(/payment reversal/)
    const result = await restoreBdRecord({ kind: "payment", id: chain.payment.id })
    expect(result.restored.payments).toBe(2)
  })

  it("a restore is refused when the money was invoiced or used again in the meantime", async () => {
    const chain = await makeChain("RestoreMoneyCo")
    actAs("admin")
    const archive = (kind: "invoice" | "payment", id: string) => archiveBdRecord({ kind, id, reason: "wrong record" })
    const isArchived = async () => (await invoiceDetail(chain.invoice.id))!.archive.archivedAt !== null
    await archive("invoice", chain.invoice.id)
    const second = await createInvoice({ workOrderId: chain.order.id, invoiceNumber: "INV-RestoreMoneyCo-2", invoiceDate: "2026-12-07", amount: "10000" })
    await expect(restoreBdRecord({ kind: "invoice", id: chain.invoice.id })).rejects.toThrow(/more than the agreed/)
    expect(await isArchived()).toBe(true)

    // The freed payment goes to other work of the same company: the first invoice cannot take it back.
    await archive("invoice", second.id)
    const other = await createEnquiry({ companyId: chain.company.id, enquiryDate: "2026-12-01", description: "More work" })
    const quote = await createQuotation({
      enquiryId: other.id,
      quoteDate: "2026-12-02",
      currency: "INR",
      items: [{ description: "QA service", quantity: "1", unitPrice: "10000" }],
    })
    await decideQuotation({ quotationId: quote.id, status: "Sent" })
    const { order } = await decideQuotation({ quotationId: quote.id, status: "Accepted" })
    await updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
    const elsewhere = await createInvoice({ workOrderId: order!.id, invoiceNumber: "INV-RestoreMoneyCo-3", invoiceDate: "2026-12-07", amount: "10000" })
    await allocatePayment({ paymentId: chain.payment.id, allocations: [{ invoiceId: elsewhere.id, amount: "10000" }] })
    await expect(restoreBdRecord({ kind: "invoice", id: chain.invoice.id })).rejects.toThrow(/already used on another invoice/)
    expect(await isArchived()).toBe(true)

    // An archived payment whose invoice was paid by another one.
    await archive("payment", chain.payment.id)
    await recordPayment({
      companyId: chain.company.id,
      paymentDate: "2026-12-08",
      amount: "10000",
      currency: "INR",
      idempotencyKey: "pay-RestoreMoneyCo-2",
      allocations: [{ invoiceId: elsewhere.id, amount: "10000" }],
    })
    await expect(restoreBdRecord({ kind: "payment", id: chain.payment.id })).rejects.toThrow(/paid more than its total/)
    // With nothing in the way it comes back.
    await expect(restoreBdRecord({ kind: "invoice", id: chain.invoice.id })).resolves.toMatchObject({ kind: "invoice" })
  })

  it("permanent delete: admin only, archived only, whole archived chain goes, audit snapshot stays", async () => {
    const chain = await makeChain("DeleteCo")
    actAs("admin")
    // Active records cannot be deleted.
    await expect(deleteArchivedBdRecord({ kind: "company", id: chain.company.id })).rejects.toThrow(/not archived/)
    await archiveBdRecord({ kind: "company", id: chain.company.id, reason: "QA delete" })
    // Non-admins cannot delete even archived records.
    actAs("manager")
    await expect(deleteArchivedBdRecord({ kind: "company", id: chain.company.id })).rejects.toBeInstanceOf(PermissionError)
    actAs("admin")
    const result = await deleteArchivedBdRecord({ kind: "company", id: chain.company.id })
    expect(result.deleted).toEqual({ companies: 1, enquiries: 2, quotations: 1, workOrders: 1, invoices: 1, payments: 1 })
    expect(result.deletedIds).toContain(chain.company.id)
    expect(result.deletedIds).toContain(chain.invoice.id)
    // Rows are really gone (not just hidden), including history/allocations.
    expect(await db.select().from(s.bdCompanies).where(eq(s.bdCompanies.id, chain.company.id))).toHaveLength(0)
    expect(await db.select().from(s.bdInvoices).where(eq(s.bdInvoices.id, chain.invoice.id))).toHaveLength(0)
    expect(await db.select().from(s.bdPayments).where(eq(s.bdPayments.id, chain.payment.id))).toHaveLength(0)
    expect(await db.select().from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.invoiceId, chain.invoice.id))).toHaveLength(0)
    expect((await listArchivedBdRecords()).rows.some((r) => r.id === chain.company.id)).toBe(false)
    // Audit snapshot survives the delete.
    const logs = await db.select().from(s.auditLogs).where(eq(s.auditLogs.entityId, chain.company.id))
    const entry = logs.find((l) => l.action === "bd.company.delete_permanent")
    expect(entry).toBeTruthy()
    expect(entry!.details).toMatchObject({ permanent: true, title: "DeleteCo", archiveReason: "QA delete" })
    expect((entry!.details as { cascade: unknown }).cascade).toEqual(result.deleted)
  })

  it("permanent delete is blocked by an active descendant; archived child deletes alone", async () => {
    const chain = await makeChain("DeleteBlockCo")
    actAs("admin")
    // Archive only the invoice; the company chain is still active around it.
    await archiveBdRecord({ kind: "invoice", id: chain.invoice.id, reason: "wrong invoice" })
    await expect(deleteArchivedBdRecord({ kind: "company", id: chain.company.id })).rejects.toThrow(/not archived/)
    // Archiving the enquiry cascade-archives quote/work (invoice already archived): deleting the enquiry
    // then removes its chain but leaves company + payment (allocation to the deleted invoice goes too).
    await archiveBdRecord({ kind: "enquiry", id: chain.enquiry.id, reason: "QA enquiry delete" })
    const result = await deleteArchivedBdRecord({ kind: "enquiry", id: chain.enquiry.id })
    expect(result.deleted).toMatchObject({ companies: 0, enquiries: 1, quotations: 1, workOrders: 1, invoices: 1, payments: 0 })
    expect(await listCompanies("DeleteBlockCo")).toHaveLength(1)
    expect((await paymentRegister({})).rows.some((r) => r.payment.id === chain.payment.id)).toBe(true)
    expect(await db.select().from(s.bdPaymentAllocations).where(eq(s.bdPaymentAllocations.paymentId, chain.payment.id))).toHaveLength(0)
  })

  it("permanent delete: a payment reversal cannot be deleted alone; the original takes it along", async () => {
    const chain = await makeChain("DeletePayCo")
    actAs("admin")
    const reversal = await reversePayment(chain.payment.id, "entered twice")
    await archiveBdRecord({ kind: "payment", id: chain.payment.id, reason: "QA payment delete" })
    await expect(deleteArchivedBdRecord({ kind: "payment", id: reversal.id })).rejects.toThrow(/payment reversal/)
    const result = await deleteArchivedBdRecord({ kind: "payment", id: chain.payment.id })
    expect(result.deleted.payments).toBe(2)
    expect(await db.select().from(s.bdPayments).where(eq(s.bdPayments.companyId, chain.company.id))).toHaveLength(0)
  })

  it("code deployed before migration 0056 still lists records and refuses archiving clearly", async () => {
    await client.exec(`
      ALTER TABLE bd_companies DROP COLUMN archived_at, DROP COLUMN archived_by, DROP COLUMN archive_reason;
      ALTER TABLE bd_enquiries DROP COLUMN archived_at, DROP COLUMN archived_by, DROP COLUMN archive_reason;
      ALTER TABLE bd_quotations DROP COLUMN archived_at, DROP COLUMN archived_by, DROP COLUMN archive_reason;
      ALTER TABLE bd_work_orders DROP COLUMN archived_at, DROP COLUMN archived_by, DROP COLUMN archive_reason;
      ALTER TABLE bd_invoices DROP COLUMN archived_at, DROP COLUMN archived_by, DROP COLUMN archive_reason;
      ALTER TABLE bd_payments DROP COLUMN archived_at, DROP COLUMN archived_by, DROP COLUMN archive_reason;
    `)
    // The archive-schema probe is cached per process (30 s); dropping columns in-process must
    // simulate the fresh process a pre-0056 deploy would be.
    resetArchiveSchemaCacheForTests()
    actAs("admin")
    expect(await bdArchiveSchemaReady()).toBe(false)
    expect(await listCompanies("CountCo")).toHaveLength(1)
    expect((await companyPage({ search: "CountCo" })).rows[0].enquiries).toBe(2)
    expect((await dashboardData()).counts).toBeTruthy()
    expect((await paymentRegister({})).rows.length).toBeGreaterThan(0)
    const { company } = await createCompany({ name: "BehindCo" })
    const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: "2026-12-01", description: "Behind enquiry" })
    expect(enquiry.id).toBeTruthy()
    await expect(archiveBdRecord({ kind: "company", id: company.id, reason: "QA cleanup" })).rejects.toThrow(/migration 0056/)
    await expect(restoreBdRecord({ kind: "company", id: company.id })).rejects.toThrow(/migration 0056/)
    expect((await listArchivedBdRecords()).schemaReady).toBe(false)
  })
})
