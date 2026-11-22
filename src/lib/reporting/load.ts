/** Loads committed business data into the reporting engine. One query set per request. */
import { and, eq, isNull, max } from "drizzle-orm"
import { getDb, type DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { today as todayFn } from "@/lib/dates"
import type { EventSource, IncomeStatus, IncomeType, LeadType, Platform, StageCategory } from "@/lib/domain"
import { getDataMode, getSettings } from "@/lib/settings"
import { MisEngine, type RLead } from "./engine"

export async function loadEngine(db: DbOrTx = getDb(), opts: { today?: string } = {}) {
  const [settings, dataMode] = await Promise.all([getSettings(db), getDataMode(db)])
  // Demo data stays visible in the isolated demo environment; live reports always select explicitly non-demo rows.
  const demoFlag = dataMode === "demo"
  const [stages, leadRows, hrRows, sources, events, income, payments, targets, fx, [last]] = await Promise.all([
    db.select().from(s.stageDefinitions),
    // Archived (soft-deleted) records leave every report, list and KPI; they stay in the database with their history.
    db.select().from(s.leads).where(and(eq(s.leads.isDemo, demoFlag), isNull(s.leads.archivedAt))),
    db.select().from(s.hrServiceLeads),
    db.select().from(s.leadSources),
    db.select().from(s.leadStageEvents),
    db.select().from(s.incomeEntries).where(eq(s.incomeEntries.isDemo, demoFlag)),
    db.select().from(s.incomePayments),
    db.select().from(s.targets).where(eq(s.targets.isDemo, demoFlag)),
    db.select().from(s.exchangeRates),
    db.select({ d: max(s.importBatches.reportingDate) }).from(s.importBatches).where(and(eq(s.importBatches.status, "committed"), eq(s.importBatches.isDemo, demoFlag))),
  ])
  const hr = new Map(hrRows.map((h) => [h.leadId, h]))
  const srcName = new Map(sources.map((x) => [x.id, x.name]))
  const leads: RLead[] = leadRows.map((l) => {
    const h = hr.get(l.id)
    return {
      id: l.id,
      type: l.leadType as LeadType,
      externalId: l.externalId,
      name: l.name,
      platform: l.platform as Platform,
      sourceName: l.sourceId ? (srcName.get(l.sourceId) ?? null) : l.sourceRaw,
      enquiryDate: l.enquiryDate,
      stageId: l.stageId,
      assignedTo: l.assignedTo,
      location: l.location,
      serviceType: h?.serviceType ?? null,
      nonConversionReason: l.nonConversionReason,
      nextFollowUp: l.nextFollowUpDate ?? h?.followUpDate ?? null,
      positionsRequired: l.positionsRequired,
      conversionStatus: h?.conversionStatus ?? null,
      jobRole: l.jobRole,
    }
  })
  return new MisEngine({
    stages: stages.map((x) => ({
      id: x.id,
      leadType: x.leadType as LeadType,
      key: x.key,
      label: x.label,
      rank: x.rank,
      category: x.category as StageCategory,
      reportLabel: x.reportLabel,
      sortOrder: x.sortOrder,
      isActive: x.isActive,
    })),
    leads,
    events: events.map((e) => ({ leadId: e.leadId, stageId: e.stageId, source: e.eventSource as EventSource, date: e.eventDate, observedFrom: e.observedFrom })),
    income: income.map((i) => ({
      id: i.id,
      externalId: i.externalId,
      type: i.incomeType as IncomeType,
      status: i.status as IncomeStatus,
      amount: Number(i.amount),
      currency: i.currency,
      incomeDate: i.incomeDate,
      invoiceDate: i.invoiceDate,
      relatedLeadId: i.relatedLeadId,
    })),
    payments: payments.map((p) => ({ entryId: p.incomeEntryId, date: p.paymentDate, amount: Number(p.amount), currency: p.currency })),
    targets: targets.map((t) => ({
      periodType: t.periodType as "month" | "quarter" | "year",
      periodStart: t.periodStart,
      incomeType: t.incomeType as IncomeType | "all",
      amount: Number(t.targetAmount),
      currency: t.currency,
    })),
    fxRates: fx.map((r) => ({ from: r.fromCurrency, to: r.toCurrency, rate: Number(r.rate), effectiveFrom: r.effectiveFrom, verified: r.verified, source: r.source })),
    settings: {
      baseCurrency: settings.baseCurrency,
      currencies: settings.currencies,
      overdueIncludesOnHold: settings.overdueIncludesOnHold,
      weekStartDay: settings.weekStartDay,
      fyStartMonth: settings.fyStartMonth,
    },
    today: opts.today ?? todayFn(settings.timeZone),
    lastImportDate: last?.d ?? null,
  })
}
