/** Loads committed business data into the reporting engine. One query set per request. */
import { and, eq, isNull, max } from "drizzle-orm"
import { getDb, type DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { today as todayFn } from "@/lib/dates"
import type { EventSource, IncomeStatus, IncomeType, LeadType, Platform, StageCategory } from "@/lib/domain"
import { getDataMode, getSettings } from "@/lib/settings"
import type { AppSettings } from "@/lib/config/defaults"
import { MisEngine, type RLead } from "./engine"
import type { ConsultantBudgetInput } from "./client"

export async function loadEngine(db: DbOrTx = getDb(), opts: { today?: string; settings?: AppSettings; dataMode?: "live" | "demo"; platform?: Platform } = {}) {
  // Callers that already read the settings pass them in: two fewer queries before the main batch.
  const [settings, dataMode] = await Promise.all([opts.settings ?? getSettings(db), opts.dataMode ?? getDataMode(db)])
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
  // Scoped load (Meta Ads / Google Ads modules): only that platform's leads and stage history reach the engine, and no
  // income, so no figure of one ad platform can include another's. Other stays a separate category.
  const scope = opts.platform ?? null
  const hr = new Map(hrRows.map((h) => [h.leadId, h]))
  const srcName = new Map(sources.map((x) => [x.id, x.name]))
  const leads: RLead[] = leadRows.filter((l) => !scope || l.platform === scope).map((l) => {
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
      recruitmentStatus: l.recruitmentStatus,
      placementStatus: l.placementStatus,
      consultationStatus: h?.consultationStatus ?? null,
      proposalAgreementStatus: h?.proposalAgreementStatus ?? null,
      followUpStatus: h?.followUpStatus ?? null,
    }
  })
  const leadIds = new Set(leads.map((l) => l.id))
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
    events: events.filter((e) => !scope || leadIds.has(e.leadId)).map((e) => ({ leadId: e.leadId, stageId: e.stageId, source: e.eventSource as EventSource, date: e.eventDate, observedFrom: e.observedFrom })),
    income: (scope ? [] : income).map((i) => ({
      id: i.id,
      externalId: i.externalId,
      type: i.incomeType as IncomeType,
      status: i.status as IncomeStatus,
      amount: Number(i.amount),
      currency: i.currency,
      incomeDate: i.incomeDate,
      invoiceDate: i.invoiceDate,
      relatedLeadId: i.relatedLeadId,
      consultantId: i.consultantId,
    })),
    payments: (scope ? [] : payments).map((p) => ({ entryId: p.incomeEntryId, date: p.paymentDate, amount: Number(p.amount), currency: p.currency })),
    targets: (scope ? [] : targets).map((t) => ({
      periodType: t.periodType as "month" | "quarter" | "year",
      periodStart: t.periodStart,
      incomeType: t.incomeType as IncomeType | "all",
      amount: Number(t.targetAmount),
      currency: t.currency,
      shortfallReason: t.shortfallReason,
      improvementSuggestion: t.improvementSuggestion,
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

/** Consultant budgets, feedback and suggestions (hand-entered), with the consultant's name, for the active data mode. */
export async function loadConsultantBudgets(db: DbOrTx = getDb()): Promise<ConsultantBudgetInput[]> {
  const demoFlag = (await getDataMode(db)) === "demo"
  const rows = await db
    .select({ b: s.consultantBudgets, name: s.user.name })
    .from(s.consultantBudgets)
    .leftJoin(s.user, eq(s.user.id, s.consultantBudgets.consultantId))
    .where(eq(s.consultantBudgets.isDemo, demoFlag))
  return rows.map(({ b, name }) => ({ consultantId: b.consultantId, consultantName: name ?? "Former user", periodStart: b.periodStart, currency: b.currency, budget: b.budgetAmount, feedback: b.feedback, suggestions: b.improvementSuggestions }))
}
