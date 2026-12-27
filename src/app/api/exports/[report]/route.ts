/**
 * Report exports: /api/exports/weekly?week=…, /monthly?month=…, /leads?type=…, /income, /bd-balances
 * format=xlsx (default) | csv. Requires the reports:export permission. Every export is audit-logged.
 * The file is written while it is being sent, after the transaction has closed. Leads are also read meanwhile, page by page.
 */
import { and, asc, count, eq, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import type { Tx } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { apiError, safeErrorFacts } from "@/lib/api"
import { audit } from "@/lib/audit"
import { formatDate, formatDateTime, formatMonth, formatRangeShort, monthRange, today as todayFn } from "@/lib/dates"
import {
  INCOME_STATUS_LABEL,
  INCOME_TYPE_LABEL,
  isLeadType,
  LEAD_TYPE_LABEL,
  PAID_PLATFORM_LABEL,
  PLATFORM_LABEL,
  TARGET_PERIOD_LABEL,
  type IncomeStatus,
  type IncomeType,
  type Platform,
} from "@/lib/domain"
import { fileResponse, fileStream, type OpenSheet } from "@/lib/export"
import { LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { resolveMonth, resolveWeek } from "@/lib/report-periods"
import { clientProfile } from "@/lib/client-profile"
import { clientSheets, monthlySheets, weeklySheets } from "@/lib/reporting/exports"
import { clientBlocks, parseAdsFilter } from "@/lib/reporting/client"
import { engineCacheScope, loadConsultantBudgets, loadEngine } from "@/lib/reporting/load"
import { monthly, monthlyOwedDates, monthlyRanges, previousRange, weekly } from "@/lib/reporting/reports"
import { bdOutstanding, bdPaymentsReceived, bdReport, invoicePage, paymentRegister } from "@/lib/business-development/service"
import { requireLeadTypeModule, requirePermission } from "@/lib/session"
import { isModuleEnabledFor } from "@/lib/modules/access"
import { rateLimitedResponse } from "@/lib/rate-limit"
import { getDataMode, getSettings } from "@/lib/settings"
import { resolveActiveOrganisationMemo, withActiveOrganisationContext, withOrganisationContext } from "@/lib/organisation-context"
import { withRequestUser } from "@/lib/session"
import { EXPORT_MAX_ROWS, EXPORT_PAGE, exportTooLarge, parseExportRange } from "@/lib/export-limits"
import { SaveTimeoutError, withSaveTimeout } from "@/lib/save-timeout"

/** Nobody waits longer than this for a file to begin. */
const PREPARE_MS = 40_000

/** The first page is read before the answer starts, so a failure there is still a plain message and not a broken file. */
async function begun<T>(pages: AsyncGenerator<T[]>): Promise<AsyncGenerator<T[]>> {
  const first = await pages.next()
  return (async function* () {
    for (let page = first; !page.done; page = await pages.next()) yield page.value
  })()
}

export async function GET(req: Request, { params }: { params: Promise<{ report: string }> }) {
  try {
    const user = await requirePermission("reports:export")
    // Whole-period workbooks are expensive to build: cap per user and organisation.
    const limited = await rateLimitedResponse(`export:user:${user.id}:org:${user.activeOrganisationId ?? "none"}`, 30, 60)
    if (limited) return limited
    const prepared = withRequestUser(user, () =>
      withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
        const { report } = await params
        const url = new URL(req.url)
        const format: "csv" | "xlsx" = url.searchParams.get("format") === "csv" ? "csv" : "xlsx"
        const settings = await getSettings()
        const today = todayFn(settings.timeZone)
        const demo = (await getDataMode()) === "demo"
        const includeDemo = url.searchParams.get("records") === "demo"
        if (includeDemo && user.role !== "admin")
          return Response.json({ error: "Only an administrator can open the separate demo-record export." }, { status: 403 })
        const demoFilter = demo || includeDemo
        const stamp = `Generated ${formatDateTime(new Date(), settings.timeZone)} by ${user.name}${demo ? " – DEMO DATA (synthetic)" : ""}`
        let sheets: OpenSheet[]
        let name: string
        // Recruitment-client profile: no Business Development content in any export.
        const client = clientProfile(serverEnv) === "recruitment"
        // Organisation modules: a switched-off Business Development module has no balances report and no section in the MIS workbooks.
        const bdOff = !(await isModuleEnabledFor(user, "business-development"))
        if ((client || bdOff) && report === "bd-balances") return Response.json({ error: "Unknown report." }, { status: 404 })

        const ads = parseAdsFilter(url.searchParams.get("ads"))
        // Optional ?from=YYYY-MM-DD&to=YYYY-MM-DD for the record exports (leads by enquiry date, income by income date), so a
        // very large export can be split. Invalid or reversed dates are refused; nothing is silently dropped.
        const range = parseExportRange(url.searchParams.get("from"), url.searchParams.get("to"))
        if (!range.ok) return Response.json({ error: range.error }, { status: 400 })
        const dateIn = (col: Parameters<typeof gte>[0]): SQL | undefined =>
          and(range.from ? gte(col, range.from) : undefined, range.to ? lte(col, range.to) : undefined)

        // The history the Weekly and Monthly pages already hold, while nothing in it has changed (load.ts).
        const reportEngine = async () => {
          const member = await resolveActiveOrganisationMemo(user.id, user.activeOrganisationId)
          const cacheScope = member ? engineCacheScope(member.organisationId, member.role, user.role) : undefined
          return loadEngine(tx, { today, settings, dataMode: demo ? "demo" : "live", cacheScope })
        }
        if (report === "weekly") {
          const w = resolveWeek(url.searchParams.get("week") ?? undefined, today, settings.weekStartDay)
          const engine = await reportEngine()
          const bd = client || bdOff ? null : await bdReport(w.range.from, w.range.to)
          const prevWeek = previousRange(w.range)
          sheets = weeklySheets(
            weekly(
              engine,
              w.range,
              bd && bd.finance.map((x) => ({ currency: x.currency, minor: x.paymentsReceivedMinor })),
              bd && bd.finance.map((x) => ({ currency: x.currency, minor: x.outstandingMinor })),
            ),
            stamp,
            bd,
            client
              ? clientSheets(clientBlocks(engine, w.range, prevWeek, [], "same-week"), { current: formatRangeShort(w.range), previous: formatRangeShort(prevWeek) }, { ads })
              : undefined,
          )
          name = `Meptor Weekly MIS ${w.range.from}`
        } else if (report === "monthly") {
          const m = resolveMonth(url.searchParams.get("month") ?? undefined, today)
          const month = monthRange(m.month)
          const engine = await reportEngine()
          const bd = client || bdOff ? null : await bdReport(month.from, month.to)
          const rep = monthly(engine, m.month, bd ? await bdPaymentsReceived(monthlyRanges(m.month, settings.fyStartMonth)) : null, bd ? await bdOutstanding(monthlyOwedDates(m.month)) : null)
          const budgets = client ? await loadConsultantBudgets(tx) : []
          sheets = monthlySheets(
            rep,
            stamp,
            bd,
            client
              ? clientSheets(
                  clientBlocks(engine, month, rep.previous, budgets),
                  { current: formatMonth(rep.month.from), previous: formatMonth(rep.previous.from) },
                  { targets: true, ads },
                )
              : undefined,
          )
          name = `Meptor Monthly MIS ${m.month.slice(0, 7)}`
        } else if (report === "leads") {
          const type = url.searchParams.get("type") ?? ""
          if (!isLeadType(type)) return Response.json({ error: "Unknown lead type." }, { status: 400 })
          await requireLeadTypeModule(type)
          // Meta Ads / Google Ads modules export only their own platform's leads; no platform = every source.
          const platformParam = url.searchParams.get("platform")
          const platform = platformParam === "meta" || platformParam === "google" ? platformParam : null
          if (platformParam && !platform) return Response.json({ error: "Unknown platform." }, { status: 400 })
          const leadWhere = and(
            eq(s.leads.leadType, type),
            eq(s.leads.isDemo, demoFilter),
            isNull(s.leads.archivedAt),
            platform ? eq(s.leads.platform, platform) : undefined,
            dateIn(s.leads.enquiryDate),
          )
          // Count first: an export above the safe size is refused with a clear message instead of exhausting memory.
          const [{ n: leadCount }] = await tx.select({ n: count() }).from(s.leads).where(leadWhere)
          if (leadCount > EXPORT_MAX_ROWS) return exportTooLarge(leadCount, "leads", "enquiry dates")
          const readPage = (db: Tx, after: { enquiryDate: string; id: string } | undefined) =>
            db
              .select({
                l: {
                  id: s.leads.id,
                  externalId: s.leads.externalId,
                  name: s.leads.name,
                  enquiryDate: s.leads.enquiryDate,
                  sourceRaw: s.leads.sourceRaw,
                  platform: s.leads.platform,
                  assignedTo: s.leads.assignedTo,
                  location: s.leads.location,
                  jobRole: s.leads.jobRole,
                  positionsRequired: s.leads.positionsRequired,
                  nonConversionReason: s.leads.nonConversionReason,
                  nextFollowUpDate: s.leads.nextFollowUpDate,
                  recruitmentStatus: s.leads.recruitmentStatus,
                  placementStatus: s.leads.placementStatus,
                  milestoneDates: s.leads.milestoneDates,
                  notes: s.leads.notes,
                },
                stage: s.stageDefinitions.label,
                source: s.leadSources.name,
                hr: s.hrServiceLeads,
              })
              .from(s.leads)
              .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
              .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
              .leftJoin(s.hrServiceLeads, eq(s.hrServiceLeads.leadId, s.leads.id))
              .where(and(leadWhere, after && sql`(${s.leads.enquiryDate}, ${s.leads.id}) > (${after.enquiryDate}::date, ${after.id}::uuid)`))
              .orderBy(asc(s.leads.enquiryDate), asc(s.leads.id))
              .limit(EXPORT_PAGE)
          const toRow = ({ l, stage, source, hr }: Awaited<ReturnType<typeof readPage>>[number]) => ({
            externalId: l.externalId,
            name: l.name,
            enquiryDate: formatDate(l.enquiryDate),
            source: source ?? l.sourceRaw,
            platform: PLATFORM_LABEL[l.platform as Platform],
            stage,
            assignedTo: l.assignedTo,
            location: l.location,
            jobRole: l.jobRole,
            positions: l.positionsRequired,
            service: hr?.serviceType ?? null,
            conversion: hr?.conversionStatus ?? null,
            reason: l.nonConversionReason,
            followUp: (l.nextFollowUpDate ?? hr?.followUpDate) ? formatDate(l.nextFollowUpDate ?? hr?.followUpDate) : null,
            recruitmentStatus: l.recruitmentStatus,
            placementStatus: l.placementStatus,
            consultationStatus: hr?.consultationStatus ?? null,
            commercialDetails: hr?.commercialDetails ?? null,
            proposalAgreementStatus: hr?.proposalAgreementStatus ?? null,
            followUpStatus: hr?.followUpStatus ?? null,
            ...Object.fromEntries(
              LEAD_DATE_FIELDS[type].map((f) => {
                const v =
                  type === "hr_service"
                    ? (
                        {
                          consultation_date: hr?.consultationDate,
                          commercial_discussion_date: hr?.commercialDiscussionDate,
                          proposal_date: hr?.proposalDate,
                          agreement_date: hr?.agreementDate,
                        } as Record<string, string | null | undefined>
                      )[f.key]
                    : l.milestoneDates?.[f.key]
                return [f.key, v ? formatDate(v) : null]
              }),
            ),
            notes: l.notes,
          })
          const organisationId = requireCurrentOrgId()
          // Runs after this transaction, one short transaction for each page: a slow download never keeps the connection from others.
          const pages = async function* () {
            let page: Awaited<ReturnType<typeof readPage>> = []
            do {
              const last = page.at(-1)?.l
              page = await withOrganisationContext(user.id, organisationId, (db) => readPage(db, last))
              yield page.map(toRow)
            } while (page.length === EXPORT_PAGE)
          }
          sheets = [
            {
              name: LEAD_TYPE_LABEL[type],
              title: `${platform ? `${PAID_PLATFORM_LABEL[platform]} – ` : ""}${LEAD_TYPE_LABEL[type]} leads`,
              notes: [stamp],
              columns: [
                { key: "externalId", header: "Record ID" },
                { key: "name", header: "Name", width: 32 },
                { key: "enquiryDate", header: "Enquiry date" },
                { key: "source", header: "Source" },
                { key: "platform", header: "Platform" },
                { key: "stage", header: "Current stage", width: 22 },
                { key: "assignedTo", header: "Assigned to" },
                { key: "location", header: "Location" },
                { key: "jobRole", header: "Job role" },
                { key: "positions", header: "Positions" },
                { key: "service", header: "HR service" },
                { key: "conversion", header: "Conversion" },
                { key: "reason", header: "Non-conversion reason", width: 28 },
                { key: "followUp", header: "Next follow-up" },
                { key: "recruitmentStatus", header: "Recruitment status", width: 24 },
                { key: "placementStatus", header: "Placement status", width: 24 },
                { key: "consultationStatus", header: "Consultation status" },
                { key: "commercialDetails", header: "Commercial details", width: 32 },
                { key: "proposalAgreementStatus", header: "Proposal / agreement status", width: 24 },
                { key: "followUpStatus", header: "Follow-up status" },
                ...LEAD_DATE_FIELDS[type].map((f) => ({ key: f.key, header: `${f.label} date` })),
                { key: "notes", header: type === "hr_service" ? "Remarks" : "Other / notes", width: 36 },
              ],
              rows: pages(),
            },
          ]
          name = `Meptor ${platform ? `${PAID_PLATFORM_LABEL[platform]} ` : ""}${LEAD_TYPE_LABEL[type]} leads ${today}`
        } else if (report === "income") {
          const db = tx
          // ?section=recruitment (candidate + employer income) or hr (HR service income): the two Income Generation sections.
          const sectionParam = url.searchParams.get("section")
          const sectionTypes = sectionParam === "recruitment" ? ["candidate", "employer"] : sectionParam === "hr" ? ["hr_service"] : null
          if (sectionParam && !sectionTypes) return Response.json({ error: "Unknown income section." }, { status: 400 })
          const entryWhere = and(
            eq(s.incomeEntries.isDemo, demoFilter),
            sectionTypes ? inArray(s.incomeEntries.incomeType, sectionTypes) : undefined,
            dateIn(s.incomeEntries.incomeDate),
          )
          const [{ n: entryCount }] = await db.select({ n: count() }).from(s.incomeEntries).where(entryWhere)
          if (entryCount > EXPORT_MAX_ROWS) return exportTooLarge(entryCount, "income records", "income dates")
          const entries = await db
            .select({
              id: s.incomeEntries.id,
              externalId: s.incomeEntries.externalId,
              incomeDate: s.incomeEntries.incomeDate,
              incomeType: s.incomeEntries.incomeType,
              status: s.incomeEntries.status,
              currency: s.incomeEntries.currency,
              amount: s.incomeEntries.amount,
              invoiceDate: s.incomeEntries.invoiceDate,
              relatedExternalId: s.incomeEntries.relatedExternalId,
              consultantId: s.incomeEntries.consultantId,
            })
            .from(s.incomeEntries)
            .where(entryWhere)
            .orderBy(asc(s.incomeEntries.incomeDate), asc(s.incomeEntries.id))
          // Only the consultants named in these rows (not every user's e-mail), and only these rows' payments.
          const consultantIds = [...new Set(entries.map((e) => e.consultantId).filter((v): v is string => !!v))]
          const consultantNames = new Map(
            consultantIds.length
              ? (await db.select({ id: s.user.id, email: s.user.email }).from(s.user).where(inArray(s.user.id, consultantIds))).map((u) => [
                  u.id,
                  u.email,
                ])
              : [],
          )
          const pays = await db
            .select({
              incomeEntryId: s.incomePayments.incomeEntryId,
              paymentDate: s.incomePayments.paymentDate,
              currency: s.incomePayments.currency,
              amount: s.incomePayments.amount,
              reference: s.incomePayments.reference,
            })
            .from(s.incomePayments)
            .where(inArray(s.incomePayments.incomeEntryId, db.select({ id: s.incomeEntries.id }).from(s.incomeEntries).where(entryWhere)))
            .orderBy(asc(s.incomePayments.paymentDate), asc(s.incomePayments.id))
          if (pays.length > EXPORT_MAX_ROWS) return exportTooLarge(pays.length, "payments", "income dates")
          const byEntry = new Map<string, typeof pays>()
          for (const p of pays) {
            const list = byEntry.get(p.incomeEntryId)
            if (list) list.push(p)
            else byEntry.set(p.incomeEntryId, [p])
          }
          const ext = new Map(entries.map((e) => [e.id, e.externalId]))
          sheets = [
            {
              name: "Income",
              title: "Income records",
              notes: [stamp, "Amounts are in the currency of each row. Collected = sum of payments."],
              columns: [
                { key: "externalId", header: "Record ID" },
                { key: "incomeDate", header: "Income date" },
                { key: "type", header: "Income type", width: 22 },
                { key: "status", header: "Status" },
                { key: "currency", header: "Currency" },
                { key: "amount", header: "Amount", numFmt: "#,##0.00" },
                { key: "collected", header: "Collected", numFmt: "#,##0.00" },
                { key: "invoiceDate", header: "Invoice date" },
                { key: "related", header: "Related lead ID" },
                { key: "consultant", header: "Consultant (user e-mail)", width: 30 },
              ],
              rows: entries.map((e) => ({
                externalId: e.externalId,
                incomeDate: formatDate(e.incomeDate),
                type: INCOME_TYPE_LABEL[e.incomeType as IncomeType],
                status: INCOME_STATUS_LABEL[e.status as IncomeStatus],
                currency: e.currency,
                amount: Number(e.amount),
                // Sum in integer paise/fils, then back to 2 decimals: no floating-point noise in the export.
                collected: (byEntry.get(e.id) ?? []).reduce((a, p) => a + Math.round(Number(p.amount) * 100), 0) / 100,
                invoiceDate: e.invoiceDate ? formatDate(e.invoiceDate) : null,
                related: e.relatedExternalId,
                consultant: e.consultantId ? (consultantNames.get(e.consultantId) ?? null) : null,
              })),
            },
            {
              name: "Payments",
              columns: [
                { key: "externalId", header: "Income record ID" },
                { key: "date", header: "Payment date" },
                { key: "currency", header: "Currency" },
                { key: "amount", header: "Amount", numFmt: "#,##0.00" },
                { key: "reference", header: "Reference" },
              ],
              rows: pays
                .filter((p) => ext.has(p.incomeEntryId))
                .map((p) => ({
                  externalId: ext.get(p.incomeEntryId),
                  date: formatDate(p.paymentDate),
                  currency: p.currency,
                  amount: Number(p.amount),
                  reference: p.reference,
                })),
            },
          ]
          name = `Meptor income ${today}`
        } else if (report === "targets") {
          const [{ n: targetCount }] = await tx.select({ n: count() }).from(s.targets).where(eq(s.targets.isDemo, demoFilter))
          if (targetCount > EXPORT_MAX_ROWS) return exportTooLarge(targetCount, "targets", "periods")
          const rows = await tx
            .select()
            .from(s.targets)
            .where(eq(s.targets.isDemo, demoFilter))
            .orderBy(asc(s.targets.periodStart), asc(s.targets.incomeType))
          sheets = [
            {
              name: "Targets",
              title: "Income targets",
              notes: [stamp, "Reason and suggestion are entered by the team on Income Generation."],
              columns: [
                { key: "periodType", header: "Period type" },
                { key: "periodStart", header: "Period start" },
                { key: "incomeType", header: "Income type", width: 22 },
                { key: "currency", header: "Currency" },
                { key: "target", header: "Target amount", numFmt: "#,##0.00" },
                { key: "reason", header: "Reason for not achieving target", width: 44 },
                { key: "suggestion", header: "Suggestion for facing the barrier", width: 44 },
                { key: "notes", header: "Notes", width: 30 },
              ],
              rows: rows.map((t) => ({
                periodType: TARGET_PERIOD_LABEL[t.periodType] ?? t.periodType,
                periodStart: formatDate(t.periodStart),
                incomeType: INCOME_TYPE_LABEL[t.incomeType as IncomeType | "all"] ?? t.incomeType,
                currency: t.currency,
                target: Number(t.targetAmount),
                reason: t.shortfallReason,
                suggestion: t.improvementSuggestion,
                notes: t.notes,
              })),
            },
          ]
          name = `Meptor targets ${today}`
        } else if (report === "recruitment-balances") {
          const db = tx
          const entries = await db
            .select({
              entry: {
                id: s.incomeEntries.id,
                externalId: s.incomeEntries.externalId,
                incomeType: s.incomeEntries.incomeType,
                status: s.incomeEntries.status,
                amount: s.incomeEntries.amount,
                currency: s.incomeEntries.currency,
                invoiceDate: s.incomeEntries.invoiceDate,
                incomeDate: s.incomeEntries.incomeDate,
                relatedExternalId: s.incomeEntries.relatedExternalId,
              },
              lead: { name: s.leads.name, externalId: s.leads.externalId },
              hr: { serviceType: s.hrServiceLeads.serviceType },
            })
            .from(s.incomeEntries)
            .leftJoin(s.leads, eq(s.leads.id, s.incomeEntries.relatedLeadId))
            .leftJoin(s.hrServiceLeads, eq(s.hrServiceLeads.leadId, s.leads.id))
            // Only invoiced / partly paid / paid entries can have a balance (the same rows the loop below keeps).
            .where(
              and(
                eq(s.incomeEntries.isDemo, demoFilter),
                or(isNull(s.leads.id), eq(s.leads.isDemo, demoFilter)),
                inArray(s.incomeEntries.status, ["invoiced", "partly_paid", "paid"]),
              ),
            )
            .orderBy(asc(s.incomeEntries.invoiceDate), asc(s.incomeEntries.externalId))
          if (entries.length > EXPORT_MAX_ROWS) return exportTooLarge(entries.length, "invoiced income records", "periods")
          // Payments of those entries only (not every payment of the organisation).
          const pays = await db
            .select({
              incomeEntryId: s.incomePayments.incomeEntryId,
              paymentDate: s.incomePayments.paymentDate,
              amount: s.incomePayments.amount,
            })
            .from(s.incomePayments)
            .where(
              inArray(
                s.incomePayments.incomeEntryId,
                db
                  .select({ id: s.incomeEntries.id })
                  .from(s.incomeEntries)
                  .where(and(eq(s.incomeEntries.isDemo, demoFilter), inArray(s.incomeEntries.status, ["invoiced", "partly_paid", "paid"]))),
              ),
            )
            .orderBy(asc(s.incomePayments.paymentDate))
          const payments = new Map<string, typeof pays>()
          for (const p of pays) {
            const list = payments.get(p.incomeEntryId)
            if (list) list.push(p)
            else payments.set(p.incomeEntryId, [p])
          }
          const rows = entries.flatMap(({ entry, lead, hr }) => {
            if (!["invoiced", "partly_paid", "paid"].includes(entry.status)) return []
            const received =
              (payments.get(entry.id) ?? [])
                .filter((p) => p.paymentDate <= today)
                .reduce((n, p) => n + Math.round(Number(p.amount) * 100), 0) / 100
            const amount = Number(entry.amount)
            const outstanding = Math.max(amount - received, 0)
            if (outstanding <= 0) return []
            return [
              {
                reference: entry.externalId,
                type: INCOME_TYPE_LABEL[entry.incomeType as IncomeType],
                company: entry.incomeType === "employer" ? (lead?.name ?? null) : null,
                candidateOrService: entry.incomeType === "employer" ? null : (lead?.name ?? null),
                relatedId: lead?.externalId ?? entry.relatedExternalId,
                service: hr?.serviceType,
                invoiceDate: formatDate(entry.invoiceDate ?? entry.incomeDate),
                currency: entry.currency,
                amount,
                received,
                outstanding,
              },
            ]
          })
          sheets = [
            {
              name: "Recruitment balances",
              title: "Recruitment outstanding balances",
              notes: [
                stamp,
                `As of ${formatDate(today)}. Uses invoice status/date and the existing income payment ledger. Outstanding is invoiced amount less payments received through the report date, floored at zero per invoice. Each row remains in its recorded currency.`,
              ],
              columns: [
                { key: "reference", header: "Income record" },
                { key: "type", header: "Income type" },
                { key: "company", header: "Employer / company" },
                { key: "candidateOrService", header: "Candidate / HR service" },
                { key: "relatedId", header: "Related CRM ID" },
                { key: "service", header: "Service" },
                { key: "invoiceDate", header: "Invoice date" },
                { key: "currency", header: "Currency" },
                { key: "amount", header: "Total invoiced", numFmt: "#,##0.00" },
                { key: "received", header: "Received", numFmt: "#,##0.00" },
                { key: "outstanding", header: "Outstanding", numFmt: "#,##0.00" },
              ],
              rows,
            },
          ]
          name = `Meptor recruitment outstanding balances ${today}`
        } else if (report === "bd-balances") {
          // Business Development receivables: every invoice with its balance today, and every payment with its allocation.
          // Row-level security scopes the data to what this user may see (bd:view); amounts converted from minor units once.
          const invoices = await invoicePage({ all: true })
          const payments = await paymentRegister({ all: true })
          const major = (minor: number) => minor / 100
          const invoiceRows = invoices.rows.map((r) => ({
            invoice: r.invoice.invoiceNumber,
            company: r.company.name,
            invoiceDate: formatDate(r.invoice.invoiceDate),
            dueDate: r.invoice.dueDate ? formatDate(r.invoice.dueDate) : null,
            currency: r.invoice.currency,
            amount: major(r.invoice.amountMinor),
            allocated: major(r.allocatedMinor),
            outstanding: major(r.outstandingMinor),
            status: r.status,
          }))
          const invoiceTotals = [...new Set(invoices.rows.map((r) => r.invoice.currency))].sort().map((currency) => {
            const group = invoices.rows.filter((r) => r.invoice.currency === currency)
            return {
              invoice: `TOTAL (${currency})`,
              company: null,
              invoiceDate: null,
              dueDate: null,
              currency,
              amount: major(group.reduce((n, r) => n + r.invoice.amountMinor, 0)),
              allocated: major(group.reduce((n, r) => n + r.allocatedMinor, 0)),
              outstanding: major(group.reduce((n, r) => n + r.outstandingMinor, 0)),
              status: "TOTAL",
            }
          })
          const paymentRows = payments.rows.map((r) => ({
            date: formatDate(r.payment.paymentDate),
            company: r.company.name,
            reference: r.payment.reference,
            method: r.payment.method,
            currency: r.payment.currency,
            amount: major(r.payment.amountMinor),
            allocated: major(r.allocatedMinor),
            unapplied: major(r.unallocatedMinor),
            status: r.status,
          }))
          const paymentTotals = [...new Set(payments.rows.map((r) => r.payment.currency))].sort().map((currency) => {
            const group = payments.rows.filter((r) => r.payment.currency === currency)
            return {
              date: null,
              company: `TOTAL (${currency})`,
              reference: null,
              method: null,
              currency,
              amount: major(group.reduce((n, r) => n + r.payment.amountMinor, 0)),
              allocated: major(group.reduce((n, r) => n + r.allocatedMinor, 0)),
              unapplied: major(group.reduce((n, r) => n + r.unallocatedMinor, 0)),
              status: "TOTAL",
            }
          })
          sheets = [
            {
              name: "Invoice balances",
              title: "Business Development invoice balances",
              notes: [
                stamp,
                `Balances as of ${formatDate(today)}. Outstanding = invoice amount minus net payment allocations (reversals deducted). Each row is in its own currency.`,
              ],
              columns: [
                { key: "invoice", header: "Invoice" },
                { key: "company", header: "Company", width: 28 },
                { key: "invoiceDate", header: "Invoice date" },
                { key: "dueDate", header: "Due date" },
                { key: "currency", header: "Currency" },
                { key: "amount", header: "Invoiced", numFmt: "#,##0.00" },
                { key: "allocated", header: "Paid", numFmt: "#,##0.00" },
                { key: "outstanding", header: "Outstanding", numFmt: "#,##0.00" },
                { key: "status", header: "Status" },
              ],
              rows: [...invoiceRows, ...invoiceTotals],
            },
            {
              name: "Payments",
              columns: [
                { key: "date", header: "Payment date" },
                { key: "company", header: "Company", width: 28 },
                { key: "reference", header: "Reference" },
                { key: "method", header: "Method" },
                { key: "currency", header: "Currency" },
                { key: "amount", header: "Amount", numFmt: "#,##0.00" },
                { key: "allocated", header: "Allocated", numFmt: "#,##0.00" },
                { key: "unapplied", header: "Unapplied", numFmt: "#,##0.00" },
                { key: "status", header: "Status" },
              ],
              rows: [...paymentRows, ...paymentTotals],
            },
          ]
          name = `Meptor BD balances ${today}`
        } else {
          return Response.json({ error: "Unknown report." }, { status: 404 })
        }

        await audit({
          userId: user.id,
          userEmail: user.email,
          action: "report.export",
          entity: report,
          details: { format, query: Object.fromEntries(url.searchParams) },
        })
        return { sheets, name, format }
      }),
    )
    const generated = await withSaveTimeout(prepared, PREPARE_MS)
    if (generated instanceof Response) return generated
    const { name, format } = generated
    const sheets = await withRequestUser(user, () =>
      withSaveTimeout(
        Promise.all(generated.sheets.map(async (x) => (Array.isArray(x.rows) ? x : { ...x, rows: await begun(x.rows as AsyncGenerator<Record<string, unknown>[]>) }))),
        PREPARE_MS,
      ),
    )
    const body = fileStream(sheets, format, (e) => console.error("[export] stopped half way", name.split(" ").slice(0, 3).join(" "), safeErrorFacts(e)))
    return fileResponse(body, `${name}.${format}`, format)
  } catch (e) {
    if (e instanceof SaveTimeoutError) return Response.json({ error: "The file took too long to prepare. Please try again in a moment." }, { status: 503 })
    return apiError(e)
  }
}
