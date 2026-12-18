import { randomBytes } from "node:crypto"
import { SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { appClient, ensureVerified, ownerClient } from "./env"
import { cleanupBdQa50, normalizeBdQaRunId, newBdQaRunId, seedBdQa50 } from "./bd-qa50-seeder"

export function bdQa50Suite() {
  describe("Business Development QA50 data on real PostgreSQL", () => {
    const runId = normalizeBdQaRunId(process.env.BD_QA_RUN_ID || newBdQaRunId())
    const tag = `BDQA:${runId}:`
    const owner = ownerClient(2)
    const app = appClient(5)
    const keyId = `bdqa-${runId}`
    const key = randomBytes(32)
    const users = {
      admin: `bdqa-${runId}-admin`,
      manager: `bdqa-${runId}-manager`,
      employee1: `bdqa-${runId}-employee1`,
      employee2: `bdqa-${runId}-employee2`,
      viewer: `bdqa-${runId}-viewer`,
    }

    const tokenFor = (subject: string) =>
      new SignJWT({ org_id: "00000000-0000-4000-8000-000000000001" })
        .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: keyId })
        .setIssuer("meptor-mis")
        .setAudience("meptor-mis-db")
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime("2m")
        .sign(key)

    const as = <T>(subject: string, fn: (tx: Parameters<Parameters<typeof app.begin>[1]>[0]) => Promise<T>) =>
      app.begin(async (tx) => {
        await tx`select set_config('app.identity_token', ${await tokenFor(subject)}, true)`
        return fn(tx)
      })

    beforeAll(async () => {
      await ensureVerified()
      process.env.DATABASE_IDENTITY_HMAC_KEY = key.toString("hex")
      process.env.DATABASE_IDENTITY_KEY_ID = keyId
      await owner`
        insert into identity_verification_keys (key_id, secret)
        values (${keyId}, ${key})
        on conflict (key_id) do update set secret = excluded.secret
      `
      await seedBdQa50(runId)
      console.log(`[bd-qa50] run ID: ${runId}`)
    })

    afterAll(async () => {
      await Promise.allSettled([owner.end(), app.end()])
    })

    describe("Companies", () => {
      it("seeds exactly 50 tagged companies with history", async () => {
        const [result] = await owner`
          select count(*)::int as count
          from bd_companies
          where name like ${`${tag}%`}
        `
        const [history] = await owner`
          select count(*)::int as count
          from bd_company_history h
          join bd_companies c on c.id = h.company_id
          where c.name like ${`${tag}%`} and h.changes::text like ${`%${runId}%`}
        `
        expect(result.count).toBe(50)
        expect(history.count).toBe(50)
      })

      it("company visibility follows verified roles and employee assignments", async () => {
        const [viewer] = await as(users.viewer, (tx) => tx`select count(*)::int as count from bd_companies where name like ${`${tag}%`}`)
        const [employee] = await as(
          users.employee1,
          (tx) => tx`select count(*)::int as count from bd_companies where name like ${`${tag}%`}`,
        )
        expect(viewer.count).toBe(50)
        expect(employee.count).toBe(25)
      })
    })

    describe("Enquiries", () => {
      it("seeds 50 enquiries with matching company links and histories", async () => {
        const [result] = await owner`
          select count(*)::int as count,
            count(*) filter (where e.company_id <> c.id)::int as broken_links
          from bd_enquiries e
          join bd_companies c on c.id = e.company_id
          where e.description like ${`${tag}%`}
        `
        const [history] = await owner`
          select count(*)::int as count
          from bd_enquiry_history h
          join bd_enquiries e on e.id = h.enquiry_id
          where e.description like ${`${tag}%`} and h.changes::text like ${`%${runId}%`}
        `
        expect(result).toEqual({ count: 50, broken_links: 0 })
        expect(history.count).toBe(50)
      })

      it("employees see only their assigned QA enquiries; viewers cannot update them", async () => {
        const [employee] = await as(
          users.employee1,
          (tx) => tx`
          select count(*)::int as count
          from bd_enquiries
          where description like ${`${tag}%`}
        `,
        )
        const viewer = await as(
          users.viewer,
          (tx) => tx`
          update bd_enquiries set notes = 'viewer write denied'
          where description like ${`${tag}%`}
          returning id
        `,
        )
        expect(employee.count).toBe(25)
        expect(viewer).toHaveLength(0)
      })
    })

    describe("Quotations", () => {
      it("seeds 30 quotations and reconciles every integer-minor-unit total to its item rows", async () => {
        const [totals] = await owner`
          select count(*)::int as count,
            count(*) filter (where q.amount_minor <> q.subtotal_minor - q.discount_minor + q.tax_minor)::int as bad_quote_math,
            count(*) filter (where q.company_id <> e.company_id)::int as broken_company_links,
            count(*) filter (where q.amount_minor <> coalesce(i.total, 0))::int as bad_item_math
          from bd_quotations q
          join bd_enquiries e on e.id = q.enquiry_id
          left join (
            select quotation_id, sum(total_minor)::bigint as total
            from bd_quotation_items
            group by quotation_id
          ) i on i.quotation_id = q.id
          where q.quote_number like ${`${tag}%`}
        `
        expect(totals).toEqual({ count: 30, bad_quote_math: 0, broken_company_links: 0, bad_item_math: 0 })
      })

      it("includes the accepted and pending/rejected/expired workflow states", async () => {
        const statuses = await owner`
          select status, count(*)::int as count
          from bd_quotations
          where quote_number like ${`${tag}%`}
          group by status
        `
        const byStatus = Object.fromEntries(statuses.map((row) => [row.status, row.count]))
        expect(byStatus.Accepted).toBe(20)
        expect(byStatus.Draft).toBeGreaterThan(0)
        expect(byStatus.Sent).toBeGreaterThan(0)
        expect(byStatus.Rejected).toBeGreaterThan(0)
        expect(byStatus.Expired).toBeGreaterThan(0)
      })
    })

    describe("Work orders", () => {
      it("seeds 20 orders, each linked to its accepted quote and enquiry", async () => {
        const [result] = await owner`
          select count(*)::int as count,
            count(*) filter (
              where w.company_id <> q.company_id
                or w.enquiry_id <> q.enquiry_id
                or q.status <> 'Accepted'
                or w.agreed_amount_minor <> q.amount_minor
            )::int as broken_links
          from bd_work_orders w
          join bd_quotations q on q.id = w.quotation_id
          where w.order_number like ${`${tag}%`}
        `
        expect(result).toEqual({ count: 20, broken_links: 0 })
      })
    })

    describe("Invoices", () => {
      it("seeds 20 invoices with company, work order, and quotation amounts reconciled", async () => {
        const [result] = await owner`
          select count(*)::int as count,
            count(*) filter (
              where i.company_id <> w.company_id
                or i.currency <> w.currency
                or i.amount_minor > w.agreed_amount_minor
            )::int as broken_links
          from bd_invoices i
          join bd_work_orders w on w.id = i.work_order_id
          where i.invoice_number like ${`${tag}%`}
        `
        expect(result).toEqual({ count: 20, broken_links: 0 })
      })
    })

    describe("Payments and allocations", () => {
      it("seeds 20 payments including one linked reversal and validates every allocation", async () => {
        const [payments] = await owner`
          select count(*)::int as count,
            count(*) filter (where reverses_payment_id is not null)::int as reversals
          from bd_payments
          where idempotency_key like ${`${tag}%`}
        `
        const [allocations] = await owner`
          select count(*)::int as count,
            count(*) filter (where p.company_id <> i.company_id or p.currency <> i.currency)::int as broken_links
          from bd_payment_allocations a
          join bd_payments p on p.id = a.payment_id
          join bd_invoices i on i.id = a.invoice_id
          where p.idempotency_key like ${`${tag}%`}
        `
        expect(payments).toEqual({ count: 20, reversals: 1 })
        expect(allocations).toEqual({ count: 20, broken_links: 0 })
      })

      it("matches outstanding balances to PostgreSQL allocation arithmetic", async () => {
        const balances = await owner`
          select i.id, i.amount_minor::bigint as amount,
            coalesce(sum(case when a.reverses_allocation_id is null then a.amount_minor else -a.amount_minor end), 0)::bigint as allocated
          from bd_invoices i
          left join bd_payment_allocations a on a.invoice_id = i.id
          where i.invoice_number like ${`${tag}%`}
          group by i.id
        `
        expect(balances).toHaveLength(20)
        for (const balance of balances) {
          expect(Number(balance.allocated)).toBeGreaterThanOrEqual(0)
          expect(Number(balance.allocated)).toBeLessThanOrEqual(Number(balance.amount))
          expect(Number(balance.amount) - Number(balance.allocated)).toBeGreaterThanOrEqual(0)
        }
      })

      it("duplicate invoice numbers and payment idempotency keys are rejected by PostgreSQL", async () => {
        const [invoice] = await owner`select * from bd_invoices where invoice_number = ${`${tag}INV-01`}`
        const [payment] = await owner`select * from bd_payments where idempotency_key = ${`${tag}payment-01`}`
        const failures: string[] = []
        try {
          await owner`insert into bd_invoices (organisation_id, invoice_number, company_id, work_order_id, invoice_date, amount_minor, currency) values (${invoice.organisation_id}, ${invoice.invoice_number}, ${invoice.company_id}, ${invoice.work_order_id}, ${invoice.invoice_date}, 1, 'INR')`
          failures.push("unexpected invoice success")
        } catch (error) {
          failures.push(String((error as { code?: string }).code))
        }
        try {
          await owner`insert into bd_payments (organisation_id, company_id, payment_date, amount_minor, currency, idempotency_key) values (${payment.organisation_id}, ${payment.company_id}, ${payment.payment_date}, 1, 'INR', ${payment.idempotency_key})`
          failures.push("unexpected payment success")
        } catch (error) {
          failures.push(String((error as { code?: string }).code))
        }
        expect(failures).toEqual(["23505", "23505"])
      })
    })

    describe("Idempotent generation", () => {
      it("reruns with the same QA run ID without duplicating any required module data", async () => {
        await seedBdQa50(runId)
        const counts = await owner`
          select
            (select count(*)::int from bd_companies where name like ${`${tag}%`}) as companies,
            (select count(*)::int from bd_enquiries where description like ${`${tag}%`}) as enquiries,
            (select count(*)::int from bd_quotations where quote_number like ${`${tag}%`}) as quotations,
            (select count(*)::int from bd_work_orders where order_number like ${`${tag}%`}) as work_orders,
            (select count(*)::int from bd_invoices where invoice_number like ${`${tag}%`}) as invoices,
            (select count(*)::int from bd_payments where idempotency_key like ${`${tag}%`}) as payments
        `
        expect(counts[0]).toEqual({ companies: 50, enquiries: 50, quotations: 30, work_orders: 20, invoices: 20, payments: 20 })
      })

      it("cleans only records carrying the explicitly supplied QA run ID", async () => {
        const cleanupRunId = normalizeBdQaRunId(`CL-${runId.slice(0, 42)}`)
        const overlappingUserId = `bdqa-${cleanupRunId}-OTHER-admin`
        const overlappingUserEmail = `${overlappingUserId}@example.com`
        await owner`
          insert into "user" (id, name, email, role, banned)
          values (${overlappingUserId}, 'Unrelated QA user', ${overlappingUserEmail}, 'employee', false)
        `
        await seedBdQa50(cleanupRunId)
        const removed = await cleanupBdQa50(cleanupRunId)
        expect(removed).toEqual({ companies: 50, enquiries: 50, quotations: 30, workOrders: 20, invoices: 20, payments: 20 })
        const [remaining] = await owner`
          select count(*)::int as count
          from bd_companies
          where name like ${`${tag}%`}
        `
        const [cleaned] = await owner`
          select count(*)::int as count
          from bd_companies
          where name like ${`BDQA:${cleanupRunId}:%`}
        `
        const [overlappingUser] = await owner`select id from "user" where id = ${overlappingUserId}`
        expect(remaining.count).toBe(50)
        expect(cleaned.count).toBe(0)
        expect(overlappingUser.id).toBe(overlappingUserId)
        await owner`delete from "user" where id = ${overlappingUserId}`
      })
    })
  })
}
