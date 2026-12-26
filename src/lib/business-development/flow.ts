/** Business Development: the deal flow from enquiry to payment. The board, the track on record pages and what the popups open with. */
import "server-only"
import { eq, inArray, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { getUserDb } from "@/db/rls"
import * as s from "@/db/schema"
import { executeRows } from "@/db/schema-requirements"
import type { CurrentUser } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { inTurn } from "@/lib/in-turn"
import { createCompany, findCompanyDuplicates, listCompanies } from "./companies"
import { createEnquiry } from "./enquiries"
import { invoiceNumberCandidates, suggestedDueDate, type OpenInvoice } from "./next-step"
import { itemName } from "./paste"
import { companyNameKey, normalisePaymentMethod } from "./rules"
import { bdLookups, assignableEmployees } from "./settings"
import { bd, bdRead, invoicedOnWork, isoToday, manage, notArchivedSql, requirePermission, requireReadPermission } from "./shared"

/** Paid so far on invoice `i`, as of today: the same rule as the invoice register. */
const paid = (today: string) => sql`coalesce((
  SELECT sum(CASE WHEN a.reverses_allocation_id IS NULL THEN a.amount_minor ELSE -a.amount_minor END)
  FROM bd_payment_allocations a JOIN bd_payments p ON p.id = a.payment_id
  WHERE a.invoice_id = i.id AND p.payment_date <= ${today}${notArchivedSql("p")}), 0)`
const invoiced = () => invoicedOnWork(sql`w.id`)

export const BOARD_CARDS = 6

export type BoardCard = {
  id: string
  company: string
  companyId: string
  /** Document number, or what the enquiry is about. */
  title: string | null
  status: string
  /** The day that matters: follow-up, valid until, expected end or due date. */
  day: string | null
  currency: string | null
  amountMinor: number | null
}
export type BoardColumn = { total: number; money: { currency: string; amountMinor: number }[]; cards: BoardCard[] }
export type Board = { quote: BoardColumn; decide: BoardColumn; work: BoardColumn; collect: BoardColumn }

/** The board as one JSON value for the dashboard's statement: this instance has one connection. Open records only, the most urgent first. */
export function boardSql(me: CurrentUser): SQL {
  const today = isoToday()
  const mine = (alias: string) => (me.role === "employee" ? sql` AND ${sql.identifier(alias)}.assignee_id = ${me.id}` : sql``)
  const column = (rows: SQL) => sql`(
    WITH x AS (${rows})
    SELECT json_build_object(
      'total', (SELECT count(*)::int FROM x),
      'money', (SELECT coalesce(json_agg(m), '[]'::json) FROM (
        SELECT currency, sum("amountMinor")::float8 AS "amountMinor" FROM x WHERE currency IS NOT NULL GROUP BY currency ORDER BY currency) m),
      'cards', (SELECT coalesce(json_agg(c), '[]'::json) FROM (
        SELECT * FROM x ORDER BY first, day NULLS LAST, id LIMIT ${BOARD_CARDS}) c)))`
  return sql`json_build_object(
      'quote', ${column(sql`
        SELECT e.id, c.name AS company, c.id AS "companyId", left(e.description, 160) AS title, e.status, 0 AS first,
               (SELECT min(f.scheduled_date) FROM bd_followup_tasks f WHERE f.enquiry_id = e.id AND f.status = 'Pending')::text AS day,
               NULL::text AS currency, NULL::float8 AS "amountMinor"
        FROM bd_enquiries e JOIN bd_companies c ON c.id = e.company_id
        WHERE (e.status IN ('New', 'Follow-up Required', 'Interested') OR (e.status = 'Quoted' AND NOT EXISTS (
          SELECT 1 FROM bd_quotations q WHERE q.enquiry_id = e.id AND q.status IN ('Draft', 'Sent', 'Accepted')${notArchivedSql("q")})))
          ${notArchivedSql("e")}${notArchivedSql("c")}${mine("e")}`)},
      'decide', ${column(sql`
        SELECT q.id, c.name AS company, c.id AS "companyId", q.quote_number AS title, q.status, CASE q.status WHEN 'Draft' THEN 0 ELSE 1 END AS first,
               q.valid_until::text AS day, q.currency::text AS currency, q.amount_minor::float8 AS "amountMinor"
        FROM bd_quotations q JOIN bd_companies c ON c.id = q.company_id JOIN bd_enquiries e ON e.id = q.enquiry_id
        WHERE q.status IN ('Draft', 'Sent')${notArchivedSql("q")}${notArchivedSql("e")}${notArchivedSql("c")}${mine("e")}`)},
      'work', ${column(sql`
        SELECT * FROM (
          SELECT w.id, c.name AS company, c.id AS "companyId", w.order_number AS title, w.status,
                 CASE w.status WHEN 'Completed' THEN 0 WHEN 'On Hold' THEN 2 ELSE 1 END AS first,
                 w.expected_end_date::text AS day, w.currency::text AS currency, (w.agreed_amount_minor - ${invoiced()})::float8 AS "amountMinor"
          FROM bd_work_orders w JOIN bd_companies c ON c.id = w.company_id
          WHERE w.status <> 'Cancelled'${notArchivedSql("w")}${notArchivedSql("c")}${mine("w")}
        ) t WHERE t.status <> 'Completed' OR t."amountMinor" > 0`)},
      'collect', ${column(sql`
        SELECT * FROM (
          SELECT i.id, c.name AS company, c.id AS "companyId", i.invoice_number AS title,
                 CASE WHEN i.due_date < ${today} THEN 'Overdue' ELSE 'Unpaid' END AS status, 0 AS first,
                 i.due_date::text AS day, i.currency::text AS currency, (i.amount_minor - ${paid(today)})::float8 AS "amountMinor"
          FROM bd_invoices i JOIN bd_companies c ON c.id = i.company_id JOIN bd_work_orders w ON w.id = i.work_order_id
          WHERE true${notArchivedSql("i")}${notArchivedSql("w")}${notArchivedSql("c")}${mine("w")}
        ) t WHERE t."amountMinor" > 0`)})`
}

export type Track = {
  enquiryId: string | null
  enquiryStatus: string
  companyId: string
  company: string
  quotes: { id: string; number: string; status: string }[]
  work: { id: string; number: string; status: string; remainingMinor: number }[]
  invoices: { id: string; workId: string; number: string; outstandingMinor: number }[]
}

/** Every record of one deal, for the track on its pages. An employee gets only what is assigned to them. */
async function _dealTrack(enquiryId: string): Promise<Track | null> {
  const me = await requirePermission("bd:view")
  if (!z.uuid().safeParse(enquiryId).success) return null
  const own = (alias: string) => (me.role === "employee" ? sql` AND ${sql.identifier(alias)}.assignee_id = ${me.id}` : sql``)
  const [row] = executeRows<Track & { mine: boolean }>(
    await getUserDb().execute(sql`
      SELECT e.id AS "enquiryId", e.status AS "enquiryStatus", c.id AS "companyId", c.name AS company, (${me.role !== "employee"}::boolean OR e.assignee_id = ${me.id}) AS mine,
        (SELECT coalesce(json_agg(json_build_object('id', q.id, 'number', q.quote_number, 'status', q.status) ORDER BY q.created_at DESC), '[]'::json)
          FROM bd_quotations q WHERE q.enquiry_id = e.id${notArchivedSql("q")}${own("e")}) AS quotes,
        (SELECT coalesce(json_agg(json_build_object('id', w.id, 'number', w.order_number, 'status', w.status,
            'remainingMinor', w.agreed_amount_minor - ${invoiced()}) ORDER BY w.created_at DESC), '[]'::json)
          FROM bd_work_orders w WHERE w.enquiry_id = e.id${notArchivedSql("w")}${own("w")}) AS work,
        (SELECT coalesce(json_agg(json_build_object('id', i.id, 'workId', w.id, 'number', i.invoice_number,
            'outstandingMinor', greatest(i.amount_minor - ${paid(isoToday())}, 0)) ORDER BY i.invoice_date, i.created_at), '[]'::json)
          FROM bd_invoices i JOIN bd_work_orders w ON w.id = i.work_order_id
          WHERE w.enquiry_id = e.id${notArchivedSql("i")}${notArchivedSql("w")}${own("w")}) AS invoices
      FROM bd_enquiries e JOIN bd_companies c ON c.id = e.company_id WHERE e.id = ${enquiryId}`),
  )
  if (!row) return null
  const { mine, ...track } = row
  return { ...track, enquiryId: mine ? track.enquiryId : null }
}

/** What the "New enquiry" popup offers. */
async function _enquiryDefaults() {
  await requireReadPermission("bd:manage")
  const [lookups, employees, companies] = await inTurn(
    () => bdLookups(),
    () => assignableEmployees(),
    () => listCompanies(),
  )
  return {
    today: isoToday(),
    services: lookups.services.map((x) => ({ id: String(x.id), name: x.name })),
    sources: lookups.sources.map((x) => ({ id: String(x.id), name: x.name })),
    employees,
    companies: companies.map(companyChoice),
  }
}
export type CompanyChoice = { id: string; name: string; contact: string | null; phone: string | null; email: string | null }
const companyChoice = (c: CompanyChoice): CompanyChoice => ({ id: c.id, name: c.name, contact: c.contact, phone: c.phone, email: c.email })

async function _companyChoices(search: string) {
  return (await listCompanies(search.slice(0, 180))).map(companyChoice)
}

async function _quotationDefaults(enquiryId: string) {
  await requireReadPermission("bd:manage")
  const [enquiry] = await getUserDb()
    .select({ description: s.bdEnquiries.description })
    .from(s.bdEnquiries)
    .where(eq(s.bdEnquiries.id, z.uuid().parse(enquiryId)))
  if (!enquiry) return null
  const [{ services }, settings] = await inTurn(
    () => bdLookups(),
    () => getSettings(getUserDb()),
  )
  return {
    today: isoToday(),
    description: enquiry.description ?? "",
    item: itemName(enquiry.description ?? ""),
    services: services.map((x) => ({ id: String(x.id), name: x.name })),
    currency: settings.baseCurrency,
    currencies: settings.currencies,
  }
}

/** Next free invoice number, today, the usual payment term and what is still to be invoiced. All of it may be changed before saving. */
async function _invoiceDefaults(workId: string) {
  await requireReadPermission("bd:finance")
  const db = getUserDb(),
    today = isoToday()
  const [work] = executeRows<{ companyId: string; currency: string; remainingMinor: number; status: string }>(
    await db.execute(sql`
      SELECT w.company_id AS "companyId", w.currency::text AS currency, w.status, (w.agreed_amount_minor - ${invoiced()})::float8 AS "remainingMinor"
      FROM bd_work_orders w WHERE w.id = ${z.uuid().parse(workId)}`),
  )
  if (!work) return null
  // Archived invoices keep their number, so they count for the series too.
  const [last] = executeRows<{ number: string | null; term: { invoiceDate: string; dueDate: string } | null }>(
    await db.execute(sql`SELECT
      (SELECT invoice_number FROM bd_invoices ORDER BY created_at DESC, id DESC LIMIT 1) AS number,
      (SELECT json_build_object('invoiceDate', invoice_date, 'dueDate', due_date) FROM bd_invoices
        WHERE due_date IS NOT NULL ORDER BY (company_id = ${work.companyId}) DESC, created_at DESC LIMIT 1) AS term`),
  )
  const wanted = invoiceNumberCandidates(last.number, today)
  const taken = new Set(
    (await db.select({ n: s.bdInvoices.invoiceNumber }).from(s.bdInvoices).where(inArray(s.bdInvoices.invoiceNumber, wanted))).map(
      (x) => x.n,
    ),
  )
  return {
    today,
    number: wanted.find((n) => !taken.has(n)) ?? "",
    dueDate: suggestedDueDate(today, last.term),
    remainingMinor: Number(work.remainingMinor),
    currency: work.currency,
    status: work.status,
  }
}

/** Without a company: who can be chosen. With one: every unpaid invoice it has, and how it paid last time. */
async function _paymentDefaults(companyId?: string) {
  await requireReadPermission("bd:finance")
  const db = getUserDb(),
    today = isoToday(),
    id = companyId ? z.uuid().parse(companyId) : null
  const [settings, companies] = await inTurn(
    () => getSettings(db),
    async () =>
      id
        ? (
            await db
              .select({
                id: s.bdCompanies.id,
                name: s.bdCompanies.name,
                contact: s.bdCompanies.contact,
                phone: s.bdCompanies.phone,
                email: s.bdCompanies.email,
              })
              .from(s.bdCompanies)
              .where(eq(s.bdCompanies.id, id))
          ).map(companyChoice)
        : (await listCompanies()).map(companyChoice),
  )
  const invoices = id
    ? executeRows<OpenInvoice>(
        await db.execute(sql`
          SELECT * FROM (
            SELECT i.id, i.invoice_number AS number, i.currency::text AS currency, i.invoice_date::text AS "invoiceDate", i.due_date::text AS "dueDate",
                   (i.amount_minor - ${paid(today)})::float8 AS "outstandingMinor"
            FROM bd_invoices i JOIN bd_work_orders w ON w.id = i.work_order_id
            WHERE i.company_id = ${id}${notArchivedSql("i")}${notArchivedSql("w")}
          ) t WHERE t."outstandingMinor" > 0 ORDER BY coalesce(t."dueDate", t."invoiceDate"), t."invoiceDate", t.number`),
      )
    : []
  const [method] = executeRows<{ method: string }>(
    await db.execute(sql`
      SELECT p.method FROM bd_payments p WHERE p.method IS NOT NULL AND p.reverses_payment_id IS NULL
      ORDER BY (p.company_id = ${id}::uuid) DESC NULLS LAST, p.created_at DESC LIMIT 1`),
  )
  return {
    today,
    companies,
    invoices: invoices.map((x) => ({ ...x, outstandingMinor: Number(x.outstandingMinor) })),
    /** Empty when no payment was recorded before: staff choose, nothing is guessed. */
    method: normalisePaymentMethod(method?.method) ?? "",
    currencies: settings.currencies,
    baseCurrency: settings.baseCurrency,
  }
}

/** Is there an invoice to pay: of this company, or of any company. */
async function _hasUnpaidInvoice(companyId?: string) {
  await requireReadPermission("bd:finance")
  const [row] = executeRows<{ owed: boolean }>(await getUserDb().execute(unpaidRead(companyId)))
  return !!row?.owed
}
export const unpaidRead = (companyId?: string) => sql<{ owed: boolean }>`
  SELECT EXISTS (
    SELECT 1 FROM bd_invoices i JOIN bd_work_orders w ON w.id = i.work_order_id
    WHERE i.amount_minor > ${paid(isoToday())}${companyId ? sql` AND i.company_id = ${z.uuid().parse(companyId)}` : sql``}${notArchivedSql("i")}${notArchivedSql("w")}
  ) AS owed`

/**
 * An enquiry from a company that may be new. The name decides: one that exists (letter case, spacing and "Pvt Ltd" aside) is used as
 * it is, any other is added first. A new name whose phone or e-mail belongs to another company is asked about, as on the company form.
 */
async function _createEnquiryForCompany(
  input: Omit<Parameters<typeof createEnquiry>[0], "companyId"> & { company: string; companyId?: string; confirmDuplicate?: boolean },
) {
  const { company, companyId, confirmDuplicate, ...enquiry } = input
  await manage()
  let id = companyId
  if (!id && !confirmDuplicate) {
    const key = companyNameKey(company)
    const same = key ? (await findCompanyDuplicates({ name: company })).filter((c) => companyNameKey(c.name) === key) : []
    if (same.length === 1) id = same[0].id
  }
  id ??= (
    await createCompany({
      name: company,
      contact: enquiry.contact,
      phone: enquiry.phone,
      email: enquiry.email,
      confirmDuplicate: !!confirmDuplicate,
      submissionKey: enquiry.submissionKey,
      submissionAttempt: enquiry.submissionAttempt,
    })
  ).company.id
  return createEnquiry({ ...enquiry, companyId: id })
}

export const dealTrack = bdRead("dealTrack", _dealTrack)
export const enquiryDefaults = bd(_enquiryDefaults)
export const companyChoices = bd(_companyChoices)
export const quotationDefaults = bd(_quotationDefaults)
export const invoiceDefaults = bd(_invoiceDefaults)
export const hasUnpaidInvoice = bdRead("hasUnpaidInvoice", _hasUnpaidInvoice)
export const paymentDefaults = bd(_paymentDefaults)
export const createEnquiryForCompany = bd(_createEnquiryForCompany)
