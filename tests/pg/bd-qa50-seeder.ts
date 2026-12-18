import { createHash, randomUUID } from "node:crypto"
import { ensureVerified, ownerClient } from "./env"

const TABLE_COUNTS = {
  companies: 50,
  enquiries: 50,
  quotations: 30,
  workOrders: 20,
  invoices: 20,
  payments: 20,
} as const

export type BdQa50Counts = typeof TABLE_COUNTS

export function normalizeBdQaRunId(value: string) {
  const runId = value.trim().toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9_-]{7,47}$/.test(runId)) {
    throw new Error("QA run ID must be 8-48 characters using letters, digits, hyphens, or underscores.")
  }
  return runId
}

export function newBdQaRunId() {
  return randomUUID().toUpperCase()
}

function rowId(runId: string, type: string, index: number) {
  const bytes = createHash("sha256").update(`meptor-bd-qa50:${runId}:${type}:${index}`).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function addDays(date: string, days: number) {
  const result = new Date(`${date}T00:00:00.000Z`)
  result.setUTCDate(result.getUTCDate() + days)
  return result.toISOString().slice(0, 10)
}

function marker(runId: string) {
  return `BDQA:${runId}:`
}

export async function seedBdQa50(runIdValue: string): Promise<{ runId: string; counts: BdQa50Counts }> {
  await ensureVerified()
  const runId = normalizeBdQaRunId(runIdValue)
  const tag = marker(runId)
  const owner = ownerClient()

  try {
    await owner.begin(async (tx) => {
      const users = {
        admin: { id: `bdqa-${runId}-admin`, role: "admin" },
        manager: { id: `bdqa-${runId}-manager`, role: "manager" },
        employee1: { id: `bdqa-${runId}-employee1`, role: "employee" },
        employee2: { id: `bdqa-${runId}-employee2`, role: "employee" },
        viewer: { id: `bdqa-${runId}-viewer`, role: "viewer" },
      }
      const QA_ORG_ID = "00000000-0000-4000-8000-000000000001"
      await tx`insert into organisations (id, name, slug, status) values (${QA_ORG_ID}, 'Meptor QA', 'meptor-qa', 'active') on conflict (id) do nothing`
      for (const [key, user] of Object.entries(users)) {
        await tx`
          insert into "user" (id, name, email, role, banned)
          values (${user.id}, ${`${tag}${key}`}, ${`${user.id}@example.com`}, ${user.role}, false)
          on conflict (id) do nothing
        `
        await tx`
          insert into organisation_members (organisation_id, user_id, role, is_default)
          values (${QA_ORG_ID}, ${user.id}, ${user.role}, true)
          on conflict (organisation_id, user_id) do nothing
        `
        const [existing] = await tx`select id, role, email from "user" where id = ${user.id}`
        if (!existing || existing.role !== user.role || existing.email !== `${user.id}@example.com`) {
          throw new Error(`The QA run user ${key} conflicts with an existing user.`)
        }
      }

      const today = new Date().toISOString().slice(0, 10)
      const companyIds: string[] = []
      for (let i = 0; i < TABLE_COUNTS.companies; i++) {
        const id = rowId(runId, "company", i)
        companyIds.push(id)
        await tx`
          insert into bd_companies (organisation_id, id, name, industry, contact, phone, email, address, notes, created_by)
          values (${QA_ORG_ID}, 
            ${id}, ${`${tag}Company ${String(i + 1).padStart(2, "0")}`}, ${["Manufacturing", "Technology", "Logistics", "Healthcare"][i % 4]},
            ${`Contact ${i + 1}`}, ${`+91 9${String(100000000 + i).padStart(9, "0")}`},
            ${`bdqa-${runId}-${i + 1}@example.com`}, ${`${i + 1} QA Road`}, ${`${tag}Synthetic QA company ${i + 1}`}, ${users.admin.id}
          )
          on conflict (id) do nothing
        `
        await tx`
          insert into bd_company_history (organisation_id, id, company_id, changes, actor_id)
          values (${QA_ORG_ID}, ${rowId(runId, "company-history", i)}, ${id}, ${JSON.stringify({ qaRunId: runId, created: { from: null, to: tag } })}::jsonb, ${users.admin.id})
          on conflict (id) do nothing
        `
      }

      const enquiryStatuses = [
        "Interested",
        "Interested",
        "New",
        "Follow-up Required",
        "Interested",
        "Quoted",
        "Work Confirmed",
        "Not Interested",
        "Closed - No Response",
        "New",
      ]
      const enquiryIds: string[] = []
      for (let i = 0; i < TABLE_COUNTS.enquiries; i++) {
        const id = rowId(runId, "enquiry", i)
        enquiryIds.push(id)
        await tx`
          insert into bd_enquiries (organisation_id, id, company_id, contact, email, enquiry_date, description, assignee_id, priority, status, notes, created_by)
          values (${QA_ORG_ID}, 
            ${id}, ${companyIds[i]}, ${`Enquiry contact ${i + 1}`}, ${`enquiry-${runId}-${i + 1}@example.com`},
            ${addDays(today, -(i % 60))}, ${`${tag}Enquiry ${i + 1}`},
            ${i % 2 === 0 ? users.employee1.id : users.employee2.id}, ${["low", "normal", "high"][i % 3]},
            ${i < 20 ? "Interested" : enquiryStatuses[i % enquiryStatuses.length]}, ${`${tag}Synthetic enquiry notes`}, ${users.admin.id}
          )
          on conflict (id) do nothing
        `
        await tx`
          insert into bd_enquiry_history (organisation_id, id, enquiry_id, changes, actor_id)
          values (${QA_ORG_ID}, ${rowId(runId, "enquiry-history", i)}, ${id}, ${JSON.stringify({ qaRunId: runId, status: { from: null, to: i < 20 ? "Interested" : enquiryStatuses[i % enquiryStatuses.length] } })}::jsonb, ${users.admin.id})
          on conflict (id) do nothing
        `
        if (i < 30) {
          await tx`
            insert into bd_follow_ups (organisation_id, id, enquiry_id, attempt_number, scheduled_date, actual_date, outcome, notes, performed_by)
            values (${QA_ORG_ID}, ${rowId(runId, "follow-up", i)}, ${id}, 1, ${today}, ${today}, ${["Connected", "No Response", "Interested"][i % 3]}, ${`${tag}Follow-up ${i + 1}`}, ${i % 2 === 0 ? users.employee1.id : users.employee2.id})
            on conflict (id) do nothing
          `
          await tx`
            insert into bd_followup_tasks (organisation_id, id, enquiry_id, scheduled_date, next_action, status, created_by)
            values (${QA_ORG_ID}, ${rowId(runId, "follow-up-task", i)}, ${id}, ${addDays(today, (i % 14) + 1)}, ${`${tag}Review enquiry ${i + 1}`}, 'Pending', ${users.admin.id})
            on conflict (id) do nothing
          `
        }
      }

      const quoteStatuses = [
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
      const quoteIds: string[] = []
      const quoteAmounts: number[] = []
      for (let i = 0; i < TABLE_COUNTS.quotations; i++) {
        const id = rowId(runId, "quotation", i)
        quoteIds.push(id)
        const subtotal = 100000 + i * 1000
        const discount = (i % 3) * 1000
        const taxRateBp = 500
        const tax = Math.floor(((subtotal - discount) * taxRateBp) / 10000)
        const total = subtotal - discount + tax
        quoteAmounts.push(total)
        const status = quoteStatuses[i]
        await tx`
          insert into bd_quotations (organisation_id, id, quote_number, company_id, enquiry_id, quote_date, valid_until, description, amount_minor, subtotal_minor, discount_minor, tax_minor, currency, status, created_by)
          values (${QA_ORG_ID}, 
            ${id}, ${`${tag}QT-${String(i + 1).padStart(2, "0")}`}, ${companyIds[i]}, ${enquiryIds[i]},
            ${addDays(today, -(i % 45))}, ${addDays(today, 30)}, ${`${tag}Quotation ${i + 1}`},
            ${total}, ${subtotal}, ${discount}, ${tax}, 'INR', ${status}, ${users.admin.id}
          )
          on conflict (id) do nothing
        `
        await tx`
          insert into bd_quotation_items (organisation_id, id, quotation_id, line_no, description, quantity_milli, unit_price_minor, discount_minor, tax_rate_bp, gross_minor, tax_minor, total_minor)
          values (${QA_ORG_ID}, ${rowId(runId, "quotation-item", i)}, ${id}, 1, ${`${tag}Service line ${i + 1}`}, 1000, ${subtotal}, ${discount}, ${taxRateBp}, ${subtotal}, ${tax}, ${total})
          on conflict (id) do nothing
        `
        const history =
          status === "Accepted"
            ? [
                { from: null, to: "Draft" },
                { from: "Draft", to: "Sent" },
                { from: "Sent", to: "Accepted" },
              ]
            : [{ from: null, to: status }]
        for (let h = 0; h < history.length; h++) {
          await tx`
            insert into bd_quotation_history (organisation_id, id, quotation_id, from_status, to_status, reason, actor_id)
            values (${QA_ORG_ID}, ${rowId(runId, `quotation-history-${i}`, h)}, ${id}, ${history[h].from}, ${history[h].to}, ${`${tag}History`}, ${users.admin.id})
            on conflict (id) do nothing
          `
        }
      }

      const workStatuses = ["In Progress", "Completed", "On Hold", "In Progress", "Cancelled"]
      const workIds: string[] = []
      for (let i = 0; i < TABLE_COUNTS.workOrders; i++) {
        const id = rowId(runId, "work-order", i)
        workIds.push(id)
        const status = workStatuses[i % workStatuses.length]
        await tx`
          insert into bd_work_orders (organisation_id, id, order_number, company_id, enquiry_id, quotation_id, description, agreed_amount_minor, currency, start_date, expected_end_date, actual_end_date, assignee_id, status, created_by)
          values (${QA_ORG_ID}, 
            ${id}, ${`${tag}WO-${String(i + 1).padStart(2, "0")}`}, ${companyIds[i]}, ${enquiryIds[i]}, ${quoteIds[i]},
            ${`${tag}Work order ${i + 1}`}, ${quoteAmounts[i]}, 'INR', ${today}, ${addDays(today, 30)},
            ${status === "Completed" ? today : null}, ${i % 2 === 0 ? users.employee1.id : users.employee2.id}, ${status}, ${users.admin.id}
          )
          on conflict (id) do nothing
        `
        await tx`
          insert into bd_work_history (organisation_id, id, work_order_id, from_status, to_status, note, actor_id)
          values (${QA_ORG_ID}, ${rowId(runId, "work-history", i)}, ${id}, null, ${status}, ${`${tag}Created`}, ${users.admin.id})
          on conflict (id) do nothing
        `
      }

      const invoiceIds: string[] = []
      for (let i = 0; i < TABLE_COUNTS.invoices; i++) {
        const id = rowId(runId, "invoice", i)
        invoiceIds.push(id)
        await tx`
          insert into bd_invoices (organisation_id, id, invoice_number, company_id, work_order_id, invoice_date, due_date, amount_minor, currency, status, created_by)
          values (${QA_ORG_ID}, 
            ${id}, ${`${tag}INV-${String(i + 1).padStart(2, "0")}`}, ${companyIds[i]}, ${workIds[i]},
            ${today}, ${addDays(today, 30)}, ${Math.floor(quoteAmounts[i] / 2)}, 'INR', 'Issued', ${users.admin.id}
          )
          on conflict (id) do nothing
        `
      }

      const paymentIds: string[] = []
      for (let i = 0; i < TABLE_COUNTS.payments - 1; i++) {
        const id = rowId(runId, "payment", i)
        paymentIds.push(id)
        const amount = 10000 + i * 100
        await tx`
          insert into bd_payments (organisation_id, id, company_id, payment_date, amount_minor, currency, method, reference, notes, idempotency_key, recorded_by)
          values (${QA_ORG_ID}, 
            ${id}, ${companyIds[i]}, ${today}, ${amount}, 'INR', ${["Bank Transfer", "Cheque", "UPI", "NEFT"][i % 4]},
            ${`${tag}REF-${String(i + 1).padStart(2, "0")}`}, ${`${tag}Payment ${i + 1}`}, ${`${tag}payment-${String(i + 1).padStart(2, "0")}`}, ${users.admin.id}
          )
          on conflict (id) do nothing
        `
        const allocationId = rowId(runId, "allocation", i)
        await tx`
          insert into bd_payment_allocations (organisation_id, id, payment_id, invoice_id, amount_minor, created_by)
          values (${QA_ORG_ID}, ${allocationId}, ${id}, ${invoiceIds[i]}, ${Math.min(amount, Math.floor(quoteAmounts[i] / 2))}, ${users.admin.id})
          on conflict (id) do nothing
        `
        if (i === 0) {
          await tx`
            insert into bd_payments (organisation_id, id, company_id, payment_date, amount_minor, currency, method, reference, notes, idempotency_key, reverses_payment_id, recorded_by)
            values (${QA_ORG_ID}, 
              ${rowId(runId, "payment-reversal", 0)}, ${companyIds[i]}, ${today}, ${amount}, 'INR', 'Bank Transfer',
              ${`${tag}REV-01`}, ${`${tag}Reversal`}, ${`${tag}reversal-01`}, ${id}, ${users.admin.id}
            )
            on conflict (id) do nothing
          `
          await tx`
            insert into bd_payment_allocations (organisation_id, id, payment_id, invoice_id, amount_minor, reverses_allocation_id, created_by)
            values (${QA_ORG_ID}, ${rowId(runId, "allocation-reversal", 0)}, ${id}, ${invoiceIds[i]}, ${Math.min(amount, Math.floor(quoteAmounts[i] / 2))}, ${allocationId}, ${users.admin.id})
            on conflict (id) do nothing
          `
          paymentIds.push(rowId(runId, "payment-reversal", 0))
        }
      }
    })
  } finally {
    await owner.end()
  }
  return { runId, counts: TABLE_COUNTS }
}

export async function cleanupBdQa50(runIdValue: string) {
  await ensureVerified()
  const runId = normalizeBdQaRunId(runIdValue)
  const owner = ownerClient()
  try {
    return await owner.begin(async (tx) => {
      const companyIds = Array.from({ length: TABLE_COUNTS.companies }, (_, i) => rowId(runId, "company", i))
      const enquiryIds = Array.from({ length: TABLE_COUNTS.enquiries }, (_, i) => rowId(runId, "enquiry", i))
      const quoteIds = Array.from({ length: TABLE_COUNTS.quotations }, (_, i) => rowId(runId, "quotation", i))
      const workIds = Array.from({ length: TABLE_COUNTS.workOrders }, (_, i) => rowId(runId, "work-order", i))
      const invoiceIds = Array.from({ length: TABLE_COUNTS.invoices }, (_, i) => rowId(runId, "invoice", i))
      const basePaymentIds = Array.from({ length: TABLE_COUNTS.payments - 1 }, (_, i) => rowId(runId, "payment", i))
      const reversalPaymentId = rowId(runId, "payment-reversal", 0)
      const paymentIds = [...basePaymentIds, reversalPaymentId]
      const allocationIds = Array.from({ length: TABLE_COUNTS.payments - 1 }, (_, i) => rowId(runId, "allocation", i))
      const reversalAllocationId = rowId(runId, "allocation-reversal", 0)
      const quoteHistoryIds = quoteIds.flatMap((_, i) =>
        Array.from({ length: i < 20 ? 3 : 1 }, (_, h) => rowId(runId, `quotation-history-${i}`, h)),
      )
      const followUpIds = Array.from({ length: 30 }, (_, i) => rowId(runId, "follow-up", i))
      const followUpTaskIds = Array.from({ length: 30 }, (_, i) => rowId(runId, "follow-up-task", i))
      const companyHistoryIds = Array.from({ length: TABLE_COUNTS.companies }, (_, i) => rowId(runId, "company-history", i))
      const enquiryHistoryIds = Array.from({ length: TABLE_COUNTS.enquiries }, (_, i) => rowId(runId, "enquiry-history", i))
      const quoteItemIds = Array.from({ length: TABLE_COUNTS.quotations }, (_, i) => rowId(runId, "quotation-item", i))
      const workHistoryIds = Array.from({ length: TABLE_COUNTS.workOrders }, (_, i) => rowId(runId, "work-history", i))
      const qaUserIds = ["admin", "manager", "employee1", "employee2", "viewer"].map((role) => `bdqa-${runId}-${role}`)

      await tx`delete from bd_payment_allocations where id = ${reversalAllocationId}`
      await tx`delete from bd_payment_allocations where id = any(${allocationIds})`
      await tx`delete from bd_payments where id = ${reversalPaymentId}`
      await tx`delete from bd_payments where id = any(${paymentIds})`
      await tx`delete from bd_invoices where id = any(${invoiceIds})`
      await tx`delete from bd_work_history where id = any(${workHistoryIds})`
      await tx`delete from bd_work_orders where id = any(${workIds})`
      await tx`delete from bd_quotation_items where id = any(${quoteItemIds})`
      await tx`delete from bd_quotation_history where id = any(${quoteHistoryIds})`
      await tx`delete from bd_quotations where id = any(${quoteIds})`
      await tx`delete from bd_follow_ups where id = any(${followUpIds})`
      await tx`delete from bd_followup_tasks where id = any(${followUpTaskIds})`
      await tx`delete from bd_enquiry_history where id = any(${enquiryHistoryIds})`
      await tx`delete from bd_enquiries where id = any(${enquiryIds})`
      await tx`delete from bd_company_history where id = any(${companyHistoryIds})`
      await tx`delete from bd_companies where id = any(${companyIds})`

      const userReferences = await tx`
        select format('%I.%I', ns.nspname, rel.relname) as relation, format('%I', attr.attname) as column
        from pg_constraint fk
        join pg_class rel on rel.oid = fk.conrelid
        join pg_namespace ns on ns.oid = rel.relnamespace
        join lateral unnest(fk.conkey) with ordinality as fk_col(attnum, ord) on true
        join lateral unnest(fk.confkey) with ordinality as pk_col(attnum, ord) on fk_col.ord = pk_col.ord
        join pg_attribute attr on attr.attrelid = rel.oid and attr.attnum = fk_col.attnum
        join pg_attribute pk_attr on pk_attr.attrelid = fk.confrelid and pk_attr.attnum = pk_col.attnum
        where fk.contype = 'f' and fk.confrelid = '"user"'::regclass and pk_attr.attname = 'id' and ns.nspname = 'public'
      `
      await tx`delete from organisation_members where user_id = any(${qaUserIds})`
      for (const reference of userReferences) {
        const [result] = await tx.unsafe(
          `select count(*)::int as count from ${reference.relation} where ${reference.column} = any($1::text[])`,
          [qaUserIds],
        )
        if (result.count > 0) throw new Error(`Cannot remove QA run users while ${reference.relation} still references them.`)
      }
      await tx`delete from "user" where id = any(${qaUserIds})`
      return {
        companies: TABLE_COUNTS.companies,
        enquiries: TABLE_COUNTS.enquiries,
        quotations: TABLE_COUNTS.quotations,
        workOrders: TABLE_COUNTS.workOrders,
        invoices: TABLE_COUNTS.invoices,
        payments: TABLE_COUNTS.payments,
      }
    })
  } finally {
    await owner.end()
  }
}
