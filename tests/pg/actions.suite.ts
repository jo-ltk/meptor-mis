/**
 * Application server actions (src/lib/business-development/service.ts) running against real PostgreSQL through the
 * RESTRICTED runtime role, with the verified-session user mocked in tests/pg/auth-state.ts. Covers the full
 * Company → Enquiry → Follow-up → Quotation → Work Order → Invoice → Payment → Balance → Report workflow, the
 * application-level permission checks (kept alongside RLS), and financial concurrency with real parallel connections.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { act } from "./auth-state"
import { appUrl, ensureVerified, ownerClient } from "./env"
import { USERS } from "./seed"

type Service = typeof import("@/lib/business-development/service")
let svc: Service
const run = Math.random().toString(36).slice(2, 8).toUpperCase()
const today = new Date().toISOString().slice(0, 10)

const settled = <T>(ps: Promise<T>[]) => Promise.allSettled(ps)
const ok = <T>(rs: PromiseSettledResult<T>[]) => rs.filter((r): r is PromiseFulfilledResult<T> => r.status === "fulfilled").map((r) => r.value)
const failed = (rs: PromiseSettledResult<unknown>[]) => rs.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason?.message ?? (r as PromiseRejectedResult).reason))

export function actionsSuite() {
  describe("Business Development server actions on real PostgreSQL (runtime role)", () => {
    const owner = ownerClient(2)
    beforeAll(async () => {
      await ensureVerified()
      process.env.DATABASE_URL = appUrl
      process.env.DATABASE_POOL_MAX = "10"
      const db = await import("@/db")
      expect(db.databaseKind()).toBe("postgres")
      svc = await import("@/lib/business-development/service")
      act("admin")
      for (const [k, u] of Object.entries(USERS))
        await owner`insert into "user" (id, name, email, role, banned) values (${u.id}, ${k}, ${`${u.id}@example.com`}, ${u.role}, ${k === "banned"}) on conflict (id) do nothing`
      await owner`insert into bd_service_types (name) values ('Svc') on conflict do nothing`
    })
    afterAll(async () => {
      const { closeDb } = await import("@/db")
      await closeDb()
      await owner.end()
    })

    /** Builds company → enquiry → accepted quote → started work order, as the Manager. */
    async function pipeline(label: string, amount = "1000.00", currency = "INR", assignee: keyof typeof USERS = "e1") {
      act("manager")
      const { company } = await svc.createCompany({ name: `${label} ${run}`, email: `${label.toLowerCase()}-${run}@example.com`.replace(/\s/g, "") })
      const enquiry = await svc.createEnquiry({ companyId: company.id, enquiryDate: today, description: `${label} enquiry`, assigneeId: USERS[assignee].id })
      const quote = await svc.createQuotation({ enquiryId: enquiry.id, quoteDate: today, amount, currency })
      await svc.decideQuotation({ quotationId: quote.id, status: "Sent" })
      const { order } = await svc.decideQuotation({ quotationId: quote.id, status: "Accepted" })
      await svc.updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
      return { company, enquiry, quote, order: order! }
    }
    const netAllocated = async (invoiceId: string) => Number((await owner`select coalesce(sum(case when reverses_allocation_id is null then amount_minor else -amount_minor end),0)::bigint as n from bd_payment_allocations where invoice_id = ${invoiceId}`)[0].n)

    describe("complete workflow: Company → Enquiry → Follow-up → Quotation → Work → Invoice → Payment → Balance → Reports", () => {
      it("runs end to end with application permissions and RLS both enforced", async () => {
        const p = await pipeline("Workflow Co", "1000.00", "INR", "e1")

        act("e1")
        await svc.addFollowUp({ enquiryId: p.enquiry.id, actualDate: today, outcome: "Connected", notes: "spoke" })
        expect((await svc.listEnquiries()).map((r) => r.enquiry.id)).toContain(p.enquiry.id)
        act("e2")
        expect((await svc.listEnquiries()).map((r) => r.enquiry.id)).not.toContain(p.enquiry.id)
        await expect(svc.addFollowUp({ enquiryId: p.enquiry.id, actualDate: today, outcome: "Connected" })).rejects.toThrow()
        await expect(svc.enquiryDetail(p.enquiry.id)).resolves.toBeNull() // RLS hides the row, so it behaves as not found
        await expect(svc.updateWorkStatus({ workOrderId: p.order.id, status: "On Hold" })).rejects.toThrow()

        act("e1")
        await svc.updateWorkStatus({ workOrderId: p.order.id, status: "On Hold" })
        await expect(svc.createCompany({ name: "Employee should not create" })).rejects.toThrow() // application check
        await expect(svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `E-${run}`, invoiceDate: today })).rejects.toThrow()
        act("manager")
        await svc.updateWorkStatus({ workOrderId: p.order.id, status: "In Progress" })

        const invoice = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-WF-${run}`, invoiceDate: today, amount: "1000.00" })
        const payment = await svc.recordPayment({ companyId: p.company.id, paymentDate: today, amount: "400.00", currency: "INR", idempotencyKey: `wf-${run}`, reference: `WF-${run}`, allocations: [{ invoiceId: invoice.id, amount: "400.00" }] })
        const bal = await svc.invoiceBalance(invoice.id)
        expect(bal).toMatchObject({ outstandingMinor: 60000, allocatedMinor: 40000 })
        expect(payment.amountMinor).toBe(40000)

        act("viewer")
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(60000)
        await expect(svc.recordPayment({ companyId: p.company.id, paymentDate: today, amount: "1.00", currency: "INR", idempotencyKey: `v-${run}`, allocations: [] })).rejects.toThrow()

        act("e1")
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(60000)
        act("e2")
        await expect(svc.invoiceBalance(invoice.id)).resolves.toBeNull()

        for (const who of ["admin", "manager", "viewer", "e1"] as const) {
          act(who)
          const report = await svc.bdReport(today.slice(0, 8) + "01", today)
          expect(report, who).toBeTruthy()
        }
        act("admin")
        expect((await svc.dashboardData()) != null).toBe(true)
      })
    })

    describe("financial concurrency (parallel connections, runtime role)", () => {
      it("competing allocations never exceed the invoice amount: 15 simultaneous 100.00 payments on a 1000.00 invoice", async () => {
        const p = await pipeline("Compete Co")
        act("manager")
        const invoice = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-C-${run}`, invoiceDate: today })
        const rs = await settled(Array.from({ length: 15 }, (_, i) => svc.recordPayment({ companyId: p.company.id, paymentDate: today, amount: "100.00", currency: "INR", idempotencyKey: `c-${run}-${i}`, allocations: [{ invoiceId: invoice.id, amount: "100.00" }] })))
        expect(ok(rs)).toHaveLength(10)
        expect(failed(rs).every((m) => /exceeds the invoice balance/i.test(m))).toBe(true)
        expect(await netAllocated(invoice.id)).toBe(100000)
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(0)
        const [{ n }] = await owner`select count(*)::int as n from bd_payments where company_id = ${p.company.id}`
        expect(n).toBe(10) // failed attempts rolled back completely
      })

      it("duplicate submissions with the same key create exactly one payment", async () => {
        const p = await pipeline("Dup Co")
        act("manager")
        const invoice = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-D-${run}`, invoiceDate: today })
        const input = { companyId: p.company.id, paymentDate: today, amount: "250.00", currency: "INR", idempotencyKey: `dup-${run}`, reference: `DUP-${run}`, allocations: [{ invoiceId: invoice.id, amount: "250.00" }] }
        await settled(Array.from({ length: 8 }, () => svc.recordPayment(input)))
        const [{ n }] = await owner`select count(*)::int as n from bd_payments where idempotency_key = ${input.idempotencyKey}`
        expect(n).toBe(1)
        expect(await netAllocated(invoice.id)).toBe(25000)
        // A later identical retry returns the original; a different payload with the same key is rejected.
        const again = await svc.recordPayment(input)
        expect(again.idempotencyKey).toBe(input.idempotencyKey)
        await expect(svc.recordPayment({ ...input, amount: "251.00", allocations: [] })).rejects.toThrow(/already used/i)
      })

      it("duplicate payment references for the same company create exactly one payment", async () => {
        const p = await pipeline("Ref Co")
        act("manager")
        const rs = await settled(Array.from({ length: 6 }, (_, i) => svc.recordPayment({ companyId: p.company.id, paymentDate: today, amount: "10.00", currency: "INR", idempotencyKey: `ref-${run}-${i}`, reference: `SAME-${run}`, allocations: [] })))
        expect(ok(rs)).toHaveLength(1)
        const [{ n }] = await owner`select count(*)::int as n from bd_payments where company_id = ${p.company.id} and reference = ${`SAME-${run}`}`
        expect(n).toBe(1)
      })

      it("simultaneous invoice creation respects the work-order ceiling and unique invoice numbers", async () => {
        const p = await pipeline("Invoice Co")
        act("manager")
        const rs = await settled(Array.from({ length: 6 }, (_, i) => svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-I-${run}-${i}`, invoiceDate: today, amount: "400.00" })))
        expect(ok(rs)).toHaveLength(2) // 2 x 400 fits in 1000; a third would not
        const [{ total }] = await owner`select coalesce(sum(amount_minor),0)::bigint as total from bd_invoices where work_order_id = ${p.order.id}`
        expect(Number(total)).toBeLessThanOrEqual(100000)
        const p2 = await pipeline("Invoice No Co")
        const same = await settled(Array.from({ length: 4 }, () => svc.createInvoice({ workOrderId: p2.order.id, invoiceNumber: `INV-SAME-${run}`, invoiceDate: today, amount: "100.00" })))
        expect(ok(same)).toHaveLength(1)
      })

      it("rejects overpayment, over-allocation, wrong-company and wrong-currency allocations", async () => {
        const a = await pipeline("Rules A")
        const b = await pipeline("Rules B")
        act("manager")
        const invA = await svc.createInvoice({ workOrderId: a.order.id, invoiceNumber: `INV-RA-${run}`, invoiceDate: today })
        const pay = (over: Record<string, unknown>) => svc.recordPayment({ companyId: a.company.id, paymentDate: today, amount: "100.00", currency: "INR", idempotencyKey: `r-${run}-${Math.random()}`, allocations: [], ...over } as never)
        await expect(pay({ allocations: [{ invoiceId: invA.id, amount: "150.00" }] })).rejects.toThrow(/exceed/i) // over-allocation of the payment
        await expect(pay({ amount: "5000.00", allocations: [{ invoiceId: invA.id, amount: "1500.00" }] })).rejects.toThrow(/exceeds the invoice balance/i)
        await expect(pay({ companyId: b.company.id, allocations: [{ invoiceId: invA.id, amount: "10.00" }] })).rejects.toThrow(/company and currency/i)
        await expect(pay({ currency: "USD", allocations: [{ invoiceId: invA.id, amount: "10.00" }] })).rejects.toThrow(/company and currency/i)
        expect(await netAllocated(invA.id)).toBe(0)
        const [{ n }] = await owner`select count(*)::int as n from bd_payments where company_id = ${a.company.id}`
        expect(n).toBe(0) // every rejected attempt rolled back, including the payment row itself
      })

      it("a payment whose second allocation fails leaves nothing behind (transaction rollback)", async () => {
        const a = await pipeline("Rollback A")
        const b = await pipeline("Rollback B")
        act("manager")
        const invA = await svc.createInvoice({ workOrderId: a.order.id, invoiceNumber: `INV-RB-${run}`, invoiceDate: today })
        const invB = await svc.createInvoice({ workOrderId: b.order.id, invoiceNumber: `INV-RBB-${run}`, invoiceDate: today })
        await expect(svc.recordPayment({ companyId: a.company.id, paymentDate: today, amount: "200.00", currency: "INR", idempotencyKey: `rb-${run}`, allocations: [{ invoiceId: invA.id, amount: "100.00" }, { invoiceId: invB.id, amount: "100.00" }] })).rejects.toThrow()
        expect(await owner`select 1 from bd_payments where idempotency_key = ${`rb-${run}`}`).toHaveLength(0)
        expect(await netAllocated(invA.id)).toBe(0)
      })

      it("concurrent reversals of one payment produce exactly one reversal and restore the balance", async () => {
        const p = await pipeline("Reverse Co")
        act("manager")
        const invoice = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-R-${run}`, invoiceDate: today })
        const payment = await svc.recordPayment({ companyId: p.company.id, paymentDate: today, amount: "300.00", currency: "INR", idempotencyKey: `rev-${run}`, allocations: [{ invoiceId: invoice.id, amount: "300.00" }] })
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(70000)
        const rs = await settled(Array.from({ length: 6 }, () => svc.reversePayment(payment.id, "customer cheque bounced")))
        expect(ok(rs)).toHaveLength(1)
        const [{ n }] = await owner`select count(*)::int as n from bd_payments where reverses_payment_id = ${payment.id}`
        expect(n).toBe(1)
        expect(await netAllocated(invoice.id)).toBe(0)
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(100000)
      })

      it("payment and reversal racing against new allocations keep every invoice balance between 0 and its amount", async () => {
        const p = await pipeline("Race Co")
        act("manager")
        const invoice = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-X-${run}`, invoiceDate: today })
        const first = await svc.recordPayment({ companyId: p.company.id, paymentDate: today, amount: "600.00", currency: "INR", idempotencyKey: `x0-${run}`, allocations: [{ invoiceId: invoice.id, amount: "600.00" }] })
        await settled([
          svc.reversePayment(first.id, "race reversal"),
          ...Array.from({ length: 6 }, (_, i) => svc.recordPayment({ companyId: p.company.id, paymentDate: today, amount: "200.00", currency: "INR", idempotencyKey: `x-${run}-${i}`, allocations: [{ invoiceId: invoice.id, amount: "200.00" }] })),
        ])
        const net = await netAllocated(invoice.id)
        expect(net).toBeGreaterThanOrEqual(0)
        expect(net).toBeLessThanOrEqual(100000)
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(100000 - net)
      })
    })
  })
}
