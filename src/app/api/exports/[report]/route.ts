/**
 * Report exports: /api/exports/weekly?week=…, /monthly?month=…, /leads?type=…, /income
 * format=xlsx (default) | csv. Requires the reports:export permission. Every export is audit-logged.
 */
import { asc, eq } from "drizzle-orm"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { apiError } from "@/lib/api"
import { audit } from "@/lib/audit"
import { formatDate, monthRange, today as todayFn } from "@/lib/dates"
import { INCOME_STATUS_LABEL, INCOME_TYPE_LABEL, isLeadType, LEAD_TYPE_LABEL, PLATFORM_LABEL, type IncomeStatus, type IncomeType, type Platform } from "@/lib/domain"
import { fileResponse, toCsv, toXlsx, type SheetSpec } from "@/lib/export"
import { resolveMonth, resolveWeek } from "@/lib/report-periods"
import { monthlySheets, weeklySheets } from "@/lib/reporting/exports"
import { loadEngine } from "@/lib/reporting/load"
import { monthly, weekly } from "@/lib/reporting/reports"
import { bdReport } from "@/lib/business-development/service"
import { requirePermission } from "@/lib/session"
import { getDataMode, getSettings } from "@/lib/settings"

export async function GET(req: Request, { params }: { params: Promise<{ report: string }> }) {
  try {
    const user = await requirePermission("reports:export")
    const { report } = await params
    const url = new URL(req.url)
    const format = url.searchParams.get("format") === "csv" ? "csv" : "xlsx"
    const settings = await getSettings()
    const today = todayFn(settings.timeZone)
    const demo = (await getDataMode()) === "demo"
    const stamp = `Generated ${new Date().toLocaleString("en-IN", { timeZone: settings.timeZone })} by ${user.name}${demo ? " – DEMO DATA (synthetic)" : ""}`
    let sheets: SheetSpec[]
    let name: string

    if (report === "weekly") {
      const w = resolveWeek(url.searchParams.get("week") ?? undefined, today, settings.weekStartDay)
      const [engine,bd]=await Promise.all([loadEngine(getDb(),{today}),bdReport(w.range.from,w.range.to)])
      sheets = weeklySheets(weekly(engine,w.range), stamp,bd)
      name = `Meptor Weekly MIS ${w.range.from}`
    } else if (report === "monthly") {
      const m = resolveMonth(url.searchParams.get("month") ?? undefined, today)
      const month=monthRange(m.month),[engine,bd]=await Promise.all([loadEngine(getDb(),{today}),bdReport(month.from,month.to)])
      sheets = monthlySheets(monthly(engine,m.month), stamp,bd)
      name = `Meptor Monthly MIS ${m.month.slice(0, 7)}`
    } else if (report === "leads") {
      const type = url.searchParams.get("type") ?? ""
      if (!isLeadType(type)) return Response.json({ error: "Unknown lead type." }, { status: 400 })
      const rows = await getDb()
        .select({ l: s.leads, stage: s.stageDefinitions.label, source: s.leadSources.name, hr: s.hrServiceLeads })
        .from(s.leads)
        .innerJoin(s.stageDefinitions, eq(s.stageDefinitions.id, s.leads.stageId))
        .leftJoin(s.leadSources, eq(s.leadSources.id, s.leads.sourceId))
        .leftJoin(s.hrServiceLeads, eq(s.hrServiceLeads.leadId, s.leads.id))
        .where(eq(s.leads.leadType, type))
        .orderBy(asc(s.leads.enquiryDate))
      sheets = [
        {
          name: LEAD_TYPE_LABEL[type],
          title: `${LEAD_TYPE_LABEL[type]} leads`,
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
          ],
          rows: rows.map(({ l, stage, source, hr }) => ({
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
            followUp: l.nextFollowUpDate ?? hr?.followUpDate ? formatDate(l.nextFollowUpDate ?? hr?.followUpDate) : null,
          })),
        },
      ]
      name = `Meptor ${LEAD_TYPE_LABEL[type]} leads ${today}`
    } else if (report === "income") {
      const db = getDb()
      const entries = await db.select().from(s.incomeEntries).orderBy(asc(s.incomeEntries.incomeDate))
      const pays = await db.select().from(s.incomePayments).orderBy(asc(s.incomePayments.paymentDate))
      const byEntry = new Map<string, typeof pays>()
      for (const p of pays) byEntry.set(p.incomeEntryId, [...(byEntry.get(p.incomeEntryId) ?? []), p])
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
          ],
          rows: entries.map((e) => ({
            externalId: e.externalId,
            incomeDate: formatDate(e.incomeDate),
            type: INCOME_TYPE_LABEL[e.incomeType as IncomeType],
            status: INCOME_STATUS_LABEL[e.status as IncomeStatus],
            currency: e.currency,
            amount: Number(e.amount),
            collected: (byEntry.get(e.id) ?? []).reduce((a, p) => a + Number(p.amount), 0),
            invoiceDate: e.invoiceDate ? formatDate(e.invoiceDate) : null,
            related: e.relatedExternalId,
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
          rows: pays.map((p) => ({ externalId: ext.get(p.incomeEntryId), date: formatDate(p.paymentDate), currency: p.currency, amount: Number(p.amount), reference: p.reference })),
        },
      ]
      name = `Meptor income ${today}`
    } else {
      return Response.json({ error: "Unknown report." }, { status: 404 })
    }

    await audit({ userId: user.id, userEmail: user.email, action: "report.export", entity: report, details: { format, query: Object.fromEntries(url.searchParams) } })
    if (format === "csv") return fileResponse(toCsv(sheets[0].columns, sheets[0].rows), `${name}.csv`, "csv")
    return fileResponse(await toXlsx(sheets), `${name}.xlsx`, "xlsx")
  } catch (e) {
    return apiError(e)
  }
}
