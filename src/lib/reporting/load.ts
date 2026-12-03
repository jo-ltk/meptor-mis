/** Loads committed business data into the reporting engine. One query set per request. */
import { eq, sql } from "drizzle-orm"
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
  // Batch all 10 reporting reads into a single SQL round trip inside the caller's RLS transaction.
  const scope = opts.platform ?? null
  const res = await db.execute(sql`
    SELECT
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, lead_type AS "leadType", key, label, rank, category, report_label AS "reportLabel", sort_order AS "sortOrder", is_active AS "isActive"
        FROM stage_definitions
      ) t) AS stages,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, lead_type AS "leadType", external_id AS "externalId", name, platform, source_id AS "sourceId", source_raw AS "sourceRaw",
               enquiry_date AS "enquiryDate", stage_id AS "stageId", assigned_to AS "assignedTo", location,
               non_conversion_reason AS "nonConversionReason", next_follow_up_date AS "nextFollowUpDate",
               positions_required AS "positionsRequired", job_role AS "jobRole", recruitment_status AS "recruitmentStatus", placement_status AS "placementStatus"
        FROM leads
        WHERE is_demo = ${demoFlag} AND archived_at IS NULL
      ) t) AS "leadRows",
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT lead_id AS "leadId", service_type AS "serviceType", follow_up_date AS "followUpDate",
               conversion_status AS "conversionStatus", consultation_status AS "consultationStatus",
               proposal_agreement_status AS "proposalAgreementStatus", follow_up_status AS "followUpStatus"
        FROM hr_service_leads
      ) t) AS "hrRows",
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, name FROM lead_sources
      ) t) AS sources,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT lead_id AS "leadId", stage_id AS "stageId", event_source AS "eventSource", event_date AS "eventDate", observed_from AS "observedFrom"
        FROM lead_stage_events
      ) t) AS events,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT id, external_id AS "externalId", income_type AS "incomeType", status, amount, currency,
               income_date AS "incomeDate", invoice_date AS "invoiceDate", related_lead_id AS "relatedLeadId", consultant_id AS "consultantId"
        FROM income_entries
        WHERE is_demo = ${demoFlag} AND ${scope === null}
      ) t) AS income,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT income_entry_id AS "incomeEntryId", payment_date AS "paymentDate", amount, currency
        FROM income_payments
        WHERE ${scope === null}
      ) t) AS payments,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT period_type AS "periodType", period_start AS "periodStart", income_type AS "incomeType",
               target_amount AS "targetAmount", currency, shortfall_reason AS "shortfallReason", improvement_suggestion AS "improvementSuggestion"
        FROM targets
        WHERE is_demo = ${demoFlag} AND ${scope === null}
      ) t) AS targets,
      (SELECT coalesce(json_agg(t), '[]'::json) FROM (
        SELECT from_currency AS "fromCurrency", to_currency AS "toCurrency", rate, effective_from AS "effectiveFrom", verified, source
        FROM exchange_rates
      ) t) AS fx,
      (SELECT max(reporting_date) FROM import_batches WHERE status = 'committed' AND is_demo = ${demoFlag}) AS "lastImportDate"
  `)
  type BatchRow = {
    stages: (typeof s.stageDefinitions.$inferSelect)[]
    leadRows: (typeof s.leads.$inferSelect)[]
    hrRows: (typeof s.hrServiceLeads.$inferSelect)[]
    sources: (typeof s.leadSources.$inferSelect)[]
    events: (typeof s.leadStageEvents.$inferSelect)[]
    income: (typeof s.incomeEntries.$inferSelect)[]
    payments: (typeof s.incomePayments.$inferSelect)[]
    targets: (typeof s.targets.$inferSelect)[]
    fx: (typeof s.exchangeRates.$inferSelect)[]
    lastImportDate: string | null
  }
  const batch = (Array.isArray(res) ? res[0] : (res as { rows: unknown[] }).rows[0]) as BatchRow
  const { stages, leadRows, hrRows, sources, events, income, payments, targets, fx, lastImportDate } = batch
  const last = { d: lastImportDate }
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
