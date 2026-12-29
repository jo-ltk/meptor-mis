import "server-only"
import { sql } from "drizzle-orm"
import { rowsOf } from "@/db/rows"
import type { DbOrTx } from "@/db"
import { inRange } from "@/lib/dates"
import { INCOME_STATUSES, INCOME_TYPE_LABEL, INCOME_STATUS_LABEL, type IncomeType } from "@/lib/domain"
import { livePaymentSql } from "@/lib/business-development/received"
import { paidParts, type IncomeBasis } from "@/lib/income-live"
import { first, type SearchParams } from "@/lib/period"
import type { MisEngine } from "@/lib/reporting/engine"
import type { IncomeRow } from "./income-client"
import type { OpenIncome } from "./income-extras-client"
import { INCOME_PAGE, INCOME_SORTS, listOrder, type BdRow, type IncomeQuery } from "./income-query"

export function incomeQuery(sp: SearchParams): IncomeQuery {
  const pick = <T extends string>(list: readonly T[], value: string | undefined) => list.find((x) => x === value)
  return {
    search: (first(sp.q) ?? "").trim(),
    status: pick(INCOME_STATUSES, first(sp.status)) ?? "",
    type: pick(["candidate", "employer", "hr_service"], first(sp.type)) ?? "",
    sort: pick(INCOME_SORTS.map((x) => x.value), first(sp.sort)) ?? "",
    show: Math.max(INCOME_PAGE, Math.trunc(Number(first(sp.show))) || 0),
  }
}

/** `recent`: the records changed last. They are sent although they may not be on screen, so that a save made here is confirmed. */
export function incomeRows(
  m: MisEngine,
  { range, types, query, recent, userName }: {
    range: IncomeBasis["range"]
    types: readonly IncomeType[]
    query: IncomeQuery
    recent: readonly string[]
    userName: ReadonlyMap<string, string>
  },
) {
  const leads = new Map(m.leads.map((l) => [l.id, l.externalId ?? l.name]))
  const relatedTo = (i: (typeof m.income)[number]) => (i.relatedLeadId ? (leads.get(i.relatedLeadId) ?? null) : null)
  const inPeriod = m.income.filter(
    (i) =>
      types.includes(i.type) &&
      (inRange(i.incomeDate, range) || inRange(i.invoiceDate, range) || m.paymentsOf(i.id).some((p) => inRange(p.date, range))),
  )
  const q = query.search.toLowerCase()
  const found = inPeriod.filter(
    (i) =>
      (!query.status || i.status === query.status) &&
      (!query.type || i.type === query.type) &&
      (!q ||
        [i.externalId, INCOME_TYPE_LABEL[i.type], INCOME_STATUS_LABEL[i.status], relatedTo(i), userName.get(i.consultantId ?? "")].some((x) =>
          x?.toLowerCase().includes(q),
        )),
  )
  const order = listOrder(query.sort)
  found.sort((a, b) => order({ id: a.id, date: a.incomeDate, amount: a.amount }, { id: b.id, date: b.incomeDate, amount: b.amount }))
  const basis = { range, asOf: m.refDate(range) }
  const row = (i: (typeof m.income)[number]): IncomeRow => ({
    id: i.id,
    externalId: i.externalId ?? i.id.slice(0, 8),
    incomeDate: i.incomeDate,
    type: i.type,
    status: i.status,
    amount: i.amount,
    currency: i.currency,
    invoiceDate: i.invoiceDate,
    ...paidParts(m.paymentsOf(i.id), basis),
    lastPayment: m.paymentsOf(i.id).reduce<string | null>((last, p) => (last && last > p.date ? last : p.date), null),
    related: relatedTo(i),
    consultantId: i.consultantId ?? null,
    consultant: userName.get(i.consultantId ?? "") ?? null,
    notes: null,
  })
  const rows = found.slice(0, query.show).map(row)
  const onScreen = new Set(rows.map((r) => r.id))
  const changed = new Set(recent)
  return {
    rows,
    total: found.length,
    any: inPeriod.length > 0,
    others: m.income.filter((i) => changed.has(i.id) && types.includes(i.type) && !onScreen.has(i.id)).map(row),
  }
}

/**
 * The Business Development half of the combined list: payments dated in the period. They have no income status or type, so a filter on
 * either leaves them out ("Paid" keeps them).
 */
export async function bdPaymentRows(db: DbOrTx, { range, query }: { range: IncomeBasis["range"]; query: IncomeQuery }) {
  if (query.type || (query.status && query.status !== "paid")) return { rows: [] as BdRow[], total: 0 }
  const like = `%${query.search.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`
  const signed = sql`CASE WHEN p.reverses_payment_id IS NULL THEN p.amount_minor ELSE -p.amount_minor END`
  const order = {
    "": sql`p.payment_date DESC`,
    oldest: sql`p.payment_date ASC`,
    highest: sql`${signed} DESC`,
    lowest: sql`${signed} ASC`,
  }[query.sort]!
  const result = await db.execute(sql`
    SELECT p.id, p.company_id AS "companyId", c.name AS company, p.payment_date::text AS date, (${signed})::float8 / 100 AS amount,
           p.currency, p.method, p.reference, (p.reverses_payment_id IS NOT NULL) AS reversal, (count(*) OVER ())::int AS total
    FROM bd_payments p
    JOIN bd_companies c ON c.id = p.company_id
    WHERE p.payment_date BETWEEN ${range.from} AND ${range.to} AND ${livePaymentSql("p")}
      ${query.search ? sql`AND (lower(c.name) LIKE ${like} OR lower(p.reference) LIKE ${like} OR lower(p.method) LIKE ${like})` : sql``}
    ORDER BY ${order}, p.id DESC
    LIMIT ${query.show}
  `)
  const rows = rowsOf(result) as (BdRow & { total: number })[]
  return { rows: rows.map((r): BdRow => ({ ...r })), total: rows[0]?.total ?? 0 }
}

/** Keeps the first `show` lines of the two halves together; each half already holds its own first `show`. */
export function combinedPage(income: IncomeRow[], bd: BdRow[], query: IncomeQuery) {
  const order = listOrder(query.sort)
  const kept = new Set(
    [...income.map((r) => ({ id: r.id, date: r.incomeDate, amount: r.amount })), ...bd].sort(order).slice(0, query.show).map((r) => r.id),
  )
  return { income: income.filter((r) => kept.has(r.id)), bd: bd.filter((r) => kept.has(r.id)), cut: income.filter((r) => !kept.has(r.id)) }
}

const OPEN_CHOICES = 20

/** Income somebody still owes money for, newest first: what "Add money" offers. */
export async function openIncome(
  db: DbOrTx,
  { organisationId, isDemo, types, search = "", basis }: {
    organisationId: string
    isDemo: boolean
    types: readonly IncomeType[]
    search?: string
    basis: IncomeBasis
  },
): Promise<{ entries: OpenIncome[]; more: boolean }> {
  const like = `%${search.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`
  const result = await db.execute(sql`
    SELECT i.id, i.external_id AS "externalId", i.income_type AS type, i.status, i.amount::float8 AS amount, i.currency,
           i.income_date::text AS "incomeDate", i.invoice_date::text AS "invoiceDate", coalesce(l.external_id, l.name) AS related, p.*
    FROM income_entries i
    LEFT JOIN leads l ON l.id = i.related_lead_id
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(amount), 0)::float8 AS paid,
             coalesce(sum(amount) FILTER (WHERE payment_date BETWEEN ${basis.range.from} AND ${basis.range.to}), 0)::float8 AS collected,
             coalesce(sum(amount) FILTER (WHERE payment_date <= ${basis.asOf}), 0)::float8 AS "paidToDate",
             max(payment_date)::text AS "lastPayment"
      FROM income_payments WHERE income_entry_id = i.id
    ) p
    WHERE i.organisation_id = ${organisationId}::uuid AND i.is_demo = ${isDemo} AND i.status <> 'cancelled'
      AND (i.related_lead_id IS NULL OR (l.id IS NOT NULL AND l.archived_at IS NULL))
      AND i.income_type IN (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
      AND i.amount::float8 - p.paid > 0.004
      ${search ? sql`AND (lower(i.external_id) LIKE ${like} OR lower(l.external_id) LIKE ${like} OR lower(l.name) LIKE ${like})` : sql``}
    ORDER BY i.income_date DESC, i.id
    LIMIT ${OPEN_CHOICES + 1}
  `)
  const rows = rowsOf(result) as OpenIncome[]
  return { entries: rows.slice(0, OPEN_CHOICES), more: rows.length > OPEN_CHOICES }
}
