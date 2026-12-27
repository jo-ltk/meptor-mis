/**
 * Application server actions (src/lib/business-development/service.ts barrel over domain modules) running against real PostgreSQL through the
 * RESTRICTED runtime role, with the verified-session user mocked in tests/pg/auth-state.ts. Covers the full
 * Company → Enquiry → Follow-up → Quotation → Work Order → Invoice → Payment → Balance → Report workflow, the
 * application-level permission checks (kept alongside RLS), and financial concurrency with real parallel connections.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { act } from "./auth-state"
import { appClient, appUrl, ensureVerified, ownerClient } from "./env"
import { USERS } from "./seed"

type Service = typeof import("@/lib/business-development/service")
let svc: Service
const run = Math.random().toString(36).slice(2, 8).toUpperCase()
const today = new Date().toISOString().slice(0, 10)

const settled = <T>(ps: Promise<T>[]) => Promise.allSettled(ps)
const ok = <T>(rs: PromiseSettledResult<T>[]) =>
  rs.filter((r): r is PromiseFulfilledResult<T> => r.status === "fulfilled").map((r) => r.value)
const failed = (rs: PromiseSettledResult<unknown>[]) =>
  rs
    .filter((r) => r.status === "rejected")
    .map((r) => String((r as PromiseRejectedResult).reason?.message ?? (r as PromiseRejectedResult).reason))

export function actionsSuite() {
  describe("Business Development server actions on real PostgreSQL (runtime role)", () => {
    const owner = ownerClient(2)
    const app = appClient(1)
    beforeAll(async () => {
      await ensureVerified()
      process.env.DATABASE_URL = appUrl
      process.env.DATABASE_POOL_MAX = "10"
      const db = await import("@/db")
      expect(db.databaseKind()).toBe("postgres")
      svc = await import("@/lib/business-development/service")
      act("admin")
      for (const [k, u] of Object.entries(USERS)) {
        await owner`insert into "user" (id, name, email, role, banned) values (${u.id}, ${k}, ${`${u.id}@example.com`}, ${u.role}, ${k === "banned"}) on conflict (id) do nothing`
        await owner`insert into organisation_members (organisation_id, user_id, role, is_default) values ('00000000-0000-4000-8000-000000000001', ${u.id}, ${u.role}, true) on conflict (organisation_id, user_id) do nothing`
      }
      await owner`insert into bd_service_types (organisation_id, name) values ('00000000-0000-4000-8000-000000000001', 'Svc') on conflict do nothing`
    })
    afterAll(async () => {
      const { closeDb } = await import("@/db")
      await closeDb()
      await owner.end()
      await app.end()
    })

    /** Builds company → enquiry → accepted quote → started work order, as the Manager. */
    async function pipeline(label: string, amount = "1000.00", currency = "INR", assignee: keyof typeof USERS = "e1") {
      act("manager")
      const { company } = await svc.createCompany({
        name: `${label} ${run}`,
        email: `${label.toLowerCase()}-${run}@example.com`.replace(/\s/g, ""),
      })
      const enquiry = await svc.createEnquiry({
        companyId: company.id,
        enquiryDate: today,
        description: `${label} enquiry`,
        assigneeId: USERS[assignee].id,
      })
      const quote = await svc.createQuotation({ enquiryId: enquiry.id, quoteDate: today, amount, currency })
      await svc.decideQuotation({ quotationId: quote.id, status: "Sent" })
      const { order } = await svc.decideQuotation({ quotationId: quote.id, status: "Accepted" })
      await svc.updateWorkStatus({ workOrderId: order!.id, status: "In Progress" })
      return { company, enquiry, quote, order: order! }
    }
    const netAllocated = async (invoiceId: string) =>
      Number(
        (
          await owner`select coalesce(sum(case when reverses_allocation_id is null then amount_minor else -amount_minor end),0)::bigint as n from bd_payment_allocations where invoice_id = ${invoiceId}`
        )[0].n,
      )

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

        const invoice = await svc.createInvoice({
          workOrderId: p.order.id,
          invoiceNumber: `INV-WF-${run}`,
          invoiceDate: today,
          amount: "1000.00",
        })
        const payment = await svc.recordPayment({
          companyId: p.company.id,
          paymentDate: today,
          amount: "400.00",
          currency: "INR",
          idempotencyKey: `wf-${run}`,
          reference: `WF-${run}`,
          allocations: [{ invoiceId: invoice.id, amount: "400.00" }],
        })
        const bal = await svc.invoiceBalance(invoice.id)
        expect(bal).toMatchObject({ outstandingMinor: 60000, allocatedMinor: 40000 })
        expect(payment.amountMinor).toBe(40000)

        act("viewer")
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(60000)
        await expect(
          svc.recordPayment({
            companyId: p.company.id,
            paymentDate: today,
            amount: "1.00",
            currency: "INR",
            idempotencyKey: `v-${run}`,
            allocations: [],
          }),
        ).rejects.toThrow()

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
        const rs = await settled(
          Array.from({ length: 15 }, (_, i) =>
            svc.recordPayment({
              companyId: p.company.id,
              paymentDate: today,
              amount: "100.00",
              currency: "INR",
              idempotencyKey: `c-${run}-${i}`,
              allocations: [{ invoiceId: invoice.id, amount: "100.00" }],
            }),
          ),
        )
        expect(ok(rs)).toHaveLength(10)
        expect(failed(rs).every((m) => /more than the invoice still needs/i.test(m))).toBe(true)
        expect(await netAllocated(invoice.id)).toBe(100000)
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(0)
        const [{ n }] = await owner`select count(*)::int as n from bd_payments where company_id = ${p.company.id}`
        expect(n).toBe(10) // failed attempts rolled back completely
      })

      it("duplicate submissions with the same key create exactly one payment", async () => {
        const p = await pipeline("Dup Co")
        act("manager")
        const invoice = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-D-${run}`, invoiceDate: today })
        const input = {
          companyId: p.company.id,
          paymentDate: today,
          amount: "250.00",
          currency: "INR",
          idempotencyKey: `dup-${run}`,
          reference: `DUP-${run}`,
          allocations: [{ invoiceId: invoice.id, amount: "250.00" }],
        }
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
        const rs = await settled(
          Array.from({ length: 6 }, (_, i) =>
            svc.recordPayment({
              companyId: p.company.id,
              paymentDate: today,
              amount: "10.00",
              currency: "INR",
              idempotencyKey: `ref-${run}-${i}`,
              reference: `SAME-${run}`,
              allocations: [],
            }),
          ),
        )
        expect(ok(rs)).toHaveLength(1)
        const [{ n }] =
          await owner`select count(*)::int as n from bd_payments where company_id = ${p.company.id} and reference = ${`SAME-${run}`}`
        expect(n).toBe(1)
      })

      it("simultaneous invoice creation respects the work-order ceiling and unique invoice numbers", async () => {
        const p = await pipeline("Invoice Co")
        act("manager")
        const rs = await settled(
          Array.from({ length: 6 }, (_, i) =>
            svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-I-${run}-${i}`, invoiceDate: today, amount: "400.00" }),
          ),
        )
        expect(ok(rs)).toHaveLength(2) // 2 x 400 fits in 1000; a third would not
        const [{ total }] =
          await owner`select coalesce(sum(amount_minor),0)::bigint as total from bd_invoices where work_order_id = ${p.order.id}`
        expect(Number(total)).toBeLessThanOrEqual(100000)
        const p2 = await pipeline("Invoice No Co")
        const same = await settled(
          Array.from({ length: 4 }, () =>
            svc.createInvoice({ workOrderId: p2.order.id, invoiceNumber: `INV-SAME-${run}`, invoiceDate: today, amount: "100.00" }),
          ),
        )
        expect(ok(same)).toHaveLength(1)
      })

      it("rejects overpayment, over-allocation, wrong-company and wrong-currency allocations", async () => {
        const a = await pipeline("Rules A")
        const b = await pipeline("Rules B")
        act("manager")
        const invA = await svc.createInvoice({ workOrderId: a.order.id, invoiceNumber: `INV-RA-${run}`, invoiceDate: today })
        const pay = (over: Record<string, unknown>) =>
          svc.recordPayment({
            companyId: a.company.id,
            paymentDate: today,
            amount: "100.00",
            currency: "INR",
            idempotencyKey: `r-${run}-${Math.random()}`,
            allocations: [],
            ...over,
          } as never)
        await expect(pay({ allocations: [{ invoiceId: invA.id, amount: "150.00" }] })).rejects.toThrow(/more than the payment/i) // over-allocation of the payment
        await expect(pay({ amount: "5000.00", allocations: [{ invoiceId: invA.id, amount: "1500.00" }] })).rejects.toThrow(
          /more than the invoice still needs/i,
        )
        await expect(pay({ companyId: b.company.id, allocations: [{ invoiceId: invA.id, amount: "10.00" }] })).rejects.toThrow(
          /in the same currency/i,
        )
        await expect(pay({ currency: "USD", allocations: [{ invoiceId: invA.id, amount: "10.00" }] })).rejects.toThrow(
          /in the same currency/i,
        )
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
        await expect(
          svc.recordPayment({
            companyId: a.company.id,
            paymentDate: today,
            amount: "200.00",
            currency: "INR",
            idempotencyKey: `rb-${run}`,
            allocations: [
              { invoiceId: invA.id, amount: "100.00" },
              { invoiceId: invB.id, amount: "100.00" },
            ],
          }),
        ).rejects.toThrow()
        expect(await owner`select 1 from bd_payments where idempotency_key = ${`rb-${run}`}`).toHaveLength(0)
        expect(await netAllocated(invA.id)).toBe(0)
      })

      it("concurrent reversals of one payment produce exactly one reversal and restore the balance", async () => {
        const p = await pipeline("Reverse Co")
        act("manager")
        const invoice = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `INV-R-${run}`, invoiceDate: today })
        const payment = await svc.recordPayment({
          companyId: p.company.id,
          paymentDate: today,
          amount: "300.00",
          currency: "INR",
          idempotencyKey: `rev-${run}`,
          allocations: [{ invoiceId: invoice.id, amount: "300.00" }],
        })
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
        const first = await svc.recordPayment({
          companyId: p.company.id,
          paymentDate: today,
          amount: "600.00",
          currency: "INR",
          idempotencyKey: `x0-${run}`,
          allocations: [{ invoiceId: invoice.id, amount: "600.00" }],
        })
        await settled([
          svc.reversePayment(first.id, "race reversal"),
          ...Array.from({ length: 6 }, (_, i) =>
            svc.recordPayment({
              companyId: p.company.id,
              paymentDate: today,
              amount: "200.00",
              currency: "INR",
              idempotencyKey: `x-${run}-${i}`,
              allocations: [{ invoiceId: invoice.id, amount: "200.00" }],
            }),
          ),
        ])
        const net = await netAllocated(invoice.id)
        expect(net).toBeGreaterThanOrEqual(0)
        expect(net).toBeLessThanOrEqual(100000)
        expect((await svc.invoiceBalance(invoice.id))?.outstandingMinor).toBe(100000 - net)
      })
    })

    describe("itemised quotations, editing with history, later allocation and registers (0010)", () => {
      it("two items of 5,000 + a taxed, discounted item: totals stored exactly and reconciled in the database", async () => {
        act("manager")
        const { company } = await svc.createCompany({ name: `Items Co ${run}`, email: `items-${run}@example.com` })
        const enquiry = await svc.createEnquiry({
          companyId: company.id,
          enquiryDate: today,
          description: "Items enquiry",
          assigneeId: USERS.e1.id,
        })
        const quote = await svc.createQuotation({
          enquiryId: enquiry.id,
          quoteDate: today,
          currency: "INR",
          items: [
            { description: "Consulting day", quantity: "1", unitPrice: "5000" },
            { description: "Consulting day", quantity: "1", unitPrice: "5,000.00" },
            { description: "Licence", quantity: "3", unitPrice: "333.33", discount: "99.99", taxRate: "18" },
          ],
        })
        // 10,000.00 + (999.99 − 99.99 = 900.00, +18% = 162.00) → subtotal 10,999.99, discount 99.99, tax 162.00, total 11,062.00
        expect(quote).toMatchObject({ subtotalMinor: 1_099_999, discountMinor: 9_999, taxMinor: 16_200, amountMinor: 1_106_200 })
        const items =
          await owner`select line_no, gross_minor, discount_minor, tax_minor, total_minor from bd_quotation_items where quotation_id = ${quote.id} order by line_no`
        expect(items.map((r) => Number(r.total_minor))).toEqual([500_000, 500_000, 106_200])
        const [{ s: sumLines }] = await owner`select sum(total_minor)::bigint as s from bd_quotation_items where quotation_id = ${quote.id}`
        expect(Number(sumLines)).toBe(quote.amountMinor)
        // The assigned employee sees the items; the other employee does not (RLS on bd_quotation_items).
        act("e1")
        expect((await svc.quotationDetail(quote.id))?.items).toHaveLength(3)
        act("e2")
        await expect(svc.quotationDetail(quote.id)).resolves.toBeNull()
        // Work order carries the grand total; accepting twice never creates a second work order.
        act("manager")
        await svc.decideQuotation({ quotationId: quote.id, status: "Sent" })
        const decisions = await settled(Array.from({ length: 5 }, () => svc.decideQuotation({ quotationId: quote.id, status: "Accepted" })))
        expect(ok(decisions)).toHaveLength(1)
        const orders = await owner`select agreed_amount_minor from bd_work_orders where quotation_id = ${quote.id}`
        expect(orders).toHaveLength(1)
        expect(Number(orders[0].agreed_amount_minor)).toBe(1_106_200)
      })

      it("rejects invalid quotations: no items, discount above line, expired acceptance, reject without reason", async () => {
        act("manager")
        const { company } = await svc.createCompany({ name: `Bad Quote Co ${run}` })
        const enquiry = await svc.createEnquiry({ companyId: company.id, enquiryDate: today, description: "x" })
        await expect(svc.createQuotation({ enquiryId: enquiry.id, quoteDate: today, currency: "INR", items: [] })).rejects.toThrow(
          /at least one/i,
        )
        await expect(
          svc.createQuotation({
            enquiryId: enquiry.id,
            quoteDate: today,
            currency: "INR",
            items: [{ description: "A", quantity: "1", unitPrice: "10", discount: "11" }],
          }),
        ).rejects.toThrow(/exceeds/i)
        await expect(
          svc.createQuotation({
            enquiryId: enquiry.id,
            quoteDate: today,
            validUntil: "2000-01-01",
            currency: "INR",
            items: [{ description: "A", quantity: "1", unitPrice: "10" }],
          }),
        ).rejects.toThrow(/valid-until/i)
        const old = await svc.createQuotation({
          enquiryId: enquiry.id,
          quoteDate: "2020-01-01",
          validUntil: "2020-01-31",
          currency: "INR",
          items: [{ description: "A", quantity: "1", unitPrice: "10" }],
        })
        await svc.decideQuotation({ quotationId: old.id, status: "Sent" })
        await expect(svc.decideQuotation({ quotationId: old.id, status: "Accepted" })).rejects.toThrow(/validity/i)
        await expect(svc.decideQuotation({ quotationId: old.id, status: "Expired" })).rejects.toThrow(/reason/i)
        await svc.decideQuotation({ quotationId: old.id, status: "Expired", reason: "Lapsed" })
        const hist = await owner`select to_status, reason from bd_quotation_history where quotation_id = ${old.id} order by changed_at`
        expect(hist.map((h) => h.to_status)).toEqual(["Draft", "Sent", "Expired"])
        expect(hist.at(-1)?.reason).toBe("Lapsed")
        expect(await owner`select 1 from bd_work_orders where quotation_id = ${old.id}`).toHaveLength(0)
      })

      it("company edit is recorded in history; duplicates are detected; employees cannot edit companies", async () => {
        act("manager")
        const { company } = await svc.createCompany({ name: `Edit Co ${run}`, phone: "+91 98470 43210" })
        const dupes = await svc.findCompanyDuplicates({ name: `edit co ${run}`, phone: "+919847043210" })
        expect(dupes.map((d) => d.id)).toContain(company.id)
        await expect(svc.createCompany({ name: "Bad Phone", phone: "call me maybe" })).rejects.toThrow()
        const res = await svc.updateCompany({
          companyId: company.id,
          name: `Edit Co ${run}`,
          phone: "+91 98470 43210",
          email: `edit-${run}@example.com`,
          industry: "Retail",
        })
        expect(res.changed).toBe(true)
        const [row] = await owner`select email, industry from bd_companies where id = ${company.id}`
        expect(row).toMatchObject({ email: `edit-${run.toLowerCase()}@example.com`, industry: "Retail" }) // stored lower-case by design
        const history = (await svc.companyHistory(company.id)).rows
        expect(history).toHaveLength(1)
        expect(Object.keys(history[0].h.changes).sort()).toEqual(["email", "industry"])
        expect(history[0].h.actorId).toBe(USERS.manager.id)
        const audit =
          await owner`select action, entity, entity_id, user_id from audit_logs where action = 'bd.company.update' and entity_id = ${company.id}`
        expect(audit).toContainEqual({
          action: "bd.company.update",
          entity: "bd_company",
          entity_id: company.id,
          user_id: USERS.manager.id,
        })
        expect(
          (
            await svc.updateCompany({
              companyId: company.id,
              name: `Edit Co ${run}`,
              phone: "+91 98470 43210",
              email: `edit-${run}@example.com`,
              industry: "Retail",
            })
          ).changed,
        ).toBe(false)
        act("e1")
        await expect(svc.updateCompany({ companyId: company.id, name: "Hijack" })).rejects.toThrow()
        act("viewer")
        await expect(svc.updateCompany({ companyId: company.id, name: "Hijack" })).rejects.toThrow()
        const [after] = await owner`select name from bd_companies where id = ${company.id}`
        expect(after.name).toBe(`Edit Co ${run}`)
        // History is append-only for the runtime role.
        await expect(app`update bd_company_history set changes = '{}'::jsonb`).rejects.toMatchObject({ code: "42501" })
      })

      it("enquiry edit: manager reassigns (employees only), employee updates notes on own enquiry only, history kept", async () => {
        act("manager")
        const { company } = await svc.createCompany({ name: `Assign Co ${run}` })
        const enquiry = await svc.createEnquiry({
          companyId: company.id,
          enquiryDate: today,
          description: "assign",
          assigneeId: USERS.e1.id,
        })
        await expect(svc.updateEnquiry({ enquiryId: enquiry.id, assigneeId: USERS.manager.id })).rejects.toThrow(/Employee/)
        await expect(svc.updateEnquiry({ enquiryId: enquiry.id, status: "Interested" })).rejects.toThrow(/reason/i)
        await svc.updateEnquiry({ enquiryId: enquiry.id, status: "Interested", reason: "Client confirmed interest by email" })
        act("e1")
        await svc.updateEnquiry({ enquiryId: enquiry.id, notes: "Called twice", priority: "high" })
        await expect(svc.updateEnquiry({ enquiryId: enquiry.id, status: "Not Interested", reason: "x" })).rejects.toThrow()
        act("e2")
        await expect(svc.updateEnquiry({ enquiryId: enquiry.id, notes: "intrusion" })).rejects.toThrow()
        act("manager")
        await svc.updateEnquiry({ enquiryId: enquiry.id, assigneeId: USERS.e2.id, description: "assign" })
        const [row] = await owner`select assignee_id, notes, priority, status from bd_enquiries where id = ${enquiry.id}`
        expect(row).toMatchObject({ assignee_id: USERS.e2.id, notes: "Called twice", priority: "high", status: "Interested" })
        const history = (await svc.enquiryHistory(enquiry.id)).rows
        expect(history.length).toBe(3)
        act("e1") // reassigned away: no longer visible
        await expect(svc.enquiryDetail(enquiry.id)).resolves.toBeNull()
        act("e2")
        expect((await svc.enquiryHistory(enquiry.id)).rows.length).toBe(3)
      })

      it("concurrent enquiry edits preserve both fields and append both history entries", async () => {
        act("manager")
        const { company } = await svc.createCompany({ name: `Concurrent Edit Co ${run}` })
        const enquiry = await svc.createEnquiry({
          companyId: company.id,
          enquiryDate: today,
          description: "Concurrent update probe",
          assigneeId: USERS.e1.id,
        })
        const updates = await Promise.all([
          svc.updateEnquiry({ enquiryId: enquiry.id, notes: `Notes ${run}` }),
          svc.updateEnquiry({ enquiryId: enquiry.id, priority: "high" }),
        ])
        expect(updates.every((result) => result.changed)).toBe(true)
        const [row] = await owner`select notes, priority from bd_enquiries where id = ${enquiry.id}`
        expect(row).toEqual({ notes: `Notes ${run}`, priority: "high" })
        const history = (await svc.enquiryHistory(enquiry.id)).rows
        expect(history).toHaveLength(2)
      })

      it("work order: manager sets schedule/assignee, employee adds progress notes on own work only", async () => {
        const p = await pipeline("Work Edit Co")
        act("manager")
        await expect(
          svc.updateWorkOrder({ workOrderId: p.order.id, startDate: "2026-02-10", expectedEndDate: "2026-02-01" }),
        ).rejects.toThrow(/before/i)
        await svc.updateWorkOrder({
          workOrderId: p.order.id,
          assigneeId: USERS.e1.id,
          startDate: "2026-02-01",
          expectedEndDate: "2026-03-01",
        })
        act("e1")
        await svc.addWorkNote(p.order.id, "Kick-off done")
        await expect(svc.updateWorkOrder({ workOrderId: p.order.id, assigneeId: USERS.e1.id })).rejects.toThrow()
        act("e2")
        await expect(svc.addWorkNote(p.order.id, "intrusion")).rejects.toThrow()
        const notes =
          await owner`select note, actor_id from bd_work_history where work_order_id = ${p.order.id} and note is not null order by changed_at`
        expect(notes.map((n) => n.note)).toEqual(
          ["Updated: assigneeId, startDate, expectedEndDate", "Kick-off done"].map((x, i) =>
            i === 0 ? expect.stringContaining("startDate") : x,
          ),
        )
        expect(notes.at(-1)?.actor_id).toBe(USERS.e1.id)
      })

      it("partial invoices default to the remaining amount; due date before invoice date is refused", async () => {
        const p = await pipeline("Partial Inv Co", "1000.00")
        act("manager")
        await expect(
          svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `PI-BAD-${run}`, invoiceDate: today, dueDate: "2000-01-01" }),
        ).rejects.toThrow(/due date/i)
        await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `PI-1-${run}`, invoiceDate: today, amount: "300.00" })
        const second = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `PI-2-${run}`, invoiceDate: today })
        expect(second.amountMinor).toBe(70000)
        await expect(
          svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `PI-3-${run}`, invoiceDate: today, amount: "0.01" }),
        ).rejects.toThrow(/cannot exceed/i)
      })

      it("unapplied payment allocated later; register status, partial payment, over-allocation and reversal", async () => {
        const p = await pipeline("Allocate Co", "1000.00")
        act("manager")
        const inv = await svc.createInvoice({ workOrderId: p.order.id, invoiceNumber: `AL-${run}`, invoiceDate: today })
        await expect(
          svc.recordPayment({
            companyId: p.company.id,
            paymentDate: "2999-01-01",
            amount: "1.00",
            currency: "INR",
            idempotencyKey: `fut-${run}`,
            allocations: [],
          }),
        ).rejects.toThrow(/future/i)
        const pay = await svc.recordPayment({
          companyId: p.company.id,
          paymentDate: today,
          amount: "600.00",
          currency: "INR",
          idempotencyKey: `al-${run}`,
          reference: `AL-${run}`,
          allocations: [],
        })
        let reg = await svc.paymentRegister({ companyId: p.company.id })
        expect(reg.rows.find((r) => r.payment.id === pay.id)).toMatchObject({ status: "Unapplied", unallocatedMinor: 60000 })
        await svc.allocatePayment({ paymentId: pay.id, allocations: [{ invoiceId: inv.id, amount: "250.00" }] })
        reg = await svc.paymentRegister({ companyId: p.company.id })
        expect(reg.rows.find((r) => r.payment.id === pay.id)).toMatchObject({
          status: "Partially applied",
          allocatedMinor: 25000,
          unallocatedMinor: 35000,
        })
        await expect(svc.allocatePayment({ paymentId: pay.id, allocations: [{ invoiceId: inv.id, amount: "350.01" }] })).rejects.toThrow(
          /more than the money left|more than the invoice still needs/i,
        )
        await svc.allocatePayment({ paymentId: pay.id, allocations: [{ invoiceId: inv.id, amount: "350.00" }] })
        const detail = await svc.invoiceDetail(inv.id)
        expect(detail).toMatchObject({ allocatedMinor: 60000, outstandingMinor: 40000, status: "Partially paid" })
        const page = await svc.invoicePage({ companyId: p.company.id })
        expect(page.rows.find((r) => r.invoice.id === inv.id)).toMatchObject({ outstandingMinor: 40000, status: "Partially paid" })
        // Employees cannot allocate; viewers cannot either.
        act("e1")
        await expect(svc.allocatePayment({ paymentId: pay.id, allocations: [{ invoiceId: inv.id, amount: "1.00" }] })).rejects.toThrow()
        act("viewer")
        await expect(svc.allocatePayment({ paymentId: pay.id, allocations: [{ invoiceId: inv.id, amount: "1.00" }] })).rejects.toThrow()
        // Fully applied payment can still be reversed from the register; balance restored, reversal row is new (append-only).
        act("manager")
        await svc.reversePayment(pay.id, "Bank recalled transfer")
        reg = await svc.paymentRegister({ companyId: p.company.id })
        expect(reg.rows.find((r) => r.payment.id === pay.id)?.status).toBe("Reversed")
        expect((await svc.invoiceDetail(inv.id))?.outstandingMinor).toBe(100000)
        await expect(svc.allocatePayment({ paymentId: pay.id, allocations: [{ invoiceId: inv.id, amount: "1.00" }] })).rejects.toThrow(
          /reversed/i,
        )
        const [{ n }] = await owner`select count(*)::int as n from bd_payments where id = ${pay.id} and amount_minor = 60000`
        expect(n).toBe(1) // original posting untouched
      })

      it("paged lists filter in SQL: employee scope, status filters, follow-up queues and pagination totals", async () => {
        act("manager")
        const { company } = await svc.createCompany({ name: `Paged Co ${run}` })
        for (let i = 0; i < 3; i++)
          await svc.createEnquiry({ companyId: company.id, enquiryDate: today, description: `paged ${i}`, assigneeId: USERS.e2.id })
        const e = await svc.createEnquiry({
          companyId: company.id,
          enquiryDate: today,
          description: "paged queue",
          assigneeId: USERS.e2.id,
        })
        const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
        await owner`insert into bd_followup_tasks (organisation_id, enquiry_id, scheduled_date, next_action) values ('00000000-0000-4000-8000-000000000001', ${e.id}, ${yesterday}, 'Overdue call')`
        act("e2")
        const mine = await svc.enquiryPage({ search: `Paged Co ${run}` })
        expect(mine.total).toBe(4)
        expect((await svc.followUpQueue("overdue")).rows.some((t) => t.enquiry.id === e.id)).toBe(true)
        expect((await svc.companyPage({ search: `Paged Co ${run}` })).total).toBe(1)
        act("e1")
        expect((await svc.enquiryPage({ search: `Paged Co ${run}` })).total).toBe(0)
        expect((await svc.followUpQueue("overdue")).rows.some((t) => t.enquiry.id === e.id)).toBe(false)
        expect((await svc.companyPage({ search: `Paged Co ${run}` })).total).toBe(0)
        expect((await svc.paymentRegister()).total).toBe(0)
        act("manager")
        expect((await svc.enquiryPage({ search: `Paged Co ${run}`, status: "Not Interested" })).total).toBe(0)
        expect((await svc.enquiryPage({ search: `Paged Co ${run}`, assigneeId: USERS.e2.id })).total).toBe(4)
        const all = await svc.companyPage({})
        expect(all.rows.length).toBeLessThanOrEqual(svc.PAGE_SIZE)
        expect(all.total).toBeGreaterThanOrEqual(all.rows.length)
      })

      it("dashboard and period report totals equal the database for the same scope", async () => {
        act("manager")
        const report = await svc.bdReport(today.slice(0, 8) + "01", today)
        const dash = await svc.dashboardData()
        const [{ n: received }] =
          await owner`select count(*)::int as n from bd_enquiries where enquiry_date between ${today.slice(0, 8) + "01"} and ${today}`
        expect(report.enquiries.received).toBe(received)
        const [{ n: sent }] = await owner`select count(*)::int as n from bd_quotations where status = 'Sent'`
        expect(dash.counts.quotesSent).toBe(sent)
        const inr = dash.financial.find((f) => f.currency === "INR")!
        const [{ s }] = await owner`select coalesce(sum(amount_minor),0)::bigint as s from bd_invoices where currency = 'INR'`
        expect(inr.invoicedMinor).toBe(Number(s))
        const [{ o }] =
          await owner`select coalesce(sum(greatest(i.amount_minor - coalesce((select sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end) from bd_payment_allocations a join bd_payments p on p.id = a.payment_id where a.invoice_id = i.id and p.payment_date <= ${today}), 0), 0)),0)::bigint as o from bd_invoices i where i.currency = 'INR'`
        expect(inr.outstandingMinor).toBe(Number(o))
      })
    })

    describe("assistant rate limit shared across instances (auth role, rate_limit table)", () => {
      it("30 simultaneous requests with a limit of 10 admit exactly 10; a new window resets the count", async () => {
        const authUrl = process.env.TEST_DATABASE_AUTH_URL
        expect(authUrl, "TEST_DATABASE_AUTH_URL is required for this check").toBeTruthy()
        process.env.AUTH_DATABASE_URL = authUrl
        const { dbRateLimit } = await import("@/lib/assistant/rate-limit")
        const key = `rl-${run}`
        const now = Date.now()
        const rs = await Promise.all(Array.from({ length: 30 }, () => dbRateLimit(key, 10, 60_000, now)))
        expect(rs.filter((r) => r.ok)).toHaveLength(10)
        const blocked = rs.find((r) => !r.ok) as { ok: false; retryAfter: number }
        expect(blocked.retryAfter).toBeGreaterThan(0)
        expect((await dbRateLimit(key, 10, 60_000, now + 61_000)).ok).toBe(true)
        const [{ n }] = await owner`select count(*)::int as n from rate_limit where key = ${`assistant:${key}`}`
        expect(n).toBe(1)
      })
    })

    describe("transaction guard rails", () => {
      it("each user-context transaction carries local statement/idle timeouts that vanish after commit", async () => {
        const { withUserContext } = await import("@/db/rls")
        const { sql } = await import("drizzle-orm")
        const inside = await withUserContext(
          USERS.manager.id,
          async (tx) =>
            (await tx.execute(
              sql`select current_setting('statement_timeout') st, current_setting('idle_in_transaction_session_timeout') it`,
            )) as unknown as { st: string; it: string }[],
        )
        expect(inside[0]).toMatchObject({ st: "25s", it: "30s" })
        const [after] = await app`select current_setting('statement_timeout') st`
        expect(after.st).not.toBe("25s")
      })
    })
  })
}
