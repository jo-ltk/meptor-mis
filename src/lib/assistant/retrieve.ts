/**
 * Predefined, read-only lookups for the AI assistant.
 *
 * Every figure comes from the existing reporting engine and report builders (lib/reporting), so the
 * assistant can never disagree with the dashboard, module pages or the Weekly / Monthly MIS.
 * Name search uses a parameterised Drizzle query (no model-written SQL). The output is:
 *   - facts:   the minimum data the model needs to phrase an answer (no notes, no extra columns,
 *              contact details only when explicitly asked for)
 *   - records: small cards shown in the chat, each with a server-built, approved link
 *   - links:   report / page links built from known routes
 *   - summary: a plain answer used when the AI service is unavailable
 */
import { isNull, and, desc, ilike, inArray, or, sql, type SQL } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import {
  addDays,
  formatDate,
  formatMonth,
  formatRangeShort,
  inRange,
  monthRange,
  monthStart,
  previousMonth,
  previousWeek,
  weekRange,
  type ISODate,
  type Range,
} from "@/lib/dates"
import {
  INCOME_STATUS_LABEL,
  INCOME_TYPE_LABEL,
  LEAD_TYPE_LABEL,
  LEAD_TYPES,
  normaliseKey,
  PLATFORM_LABEL,
  PLATFORMS,
  type LeadType,
} from "@/lib/domain"
import { formatInt, formatMoney, formatPct } from "@/lib/format"
import { presetRange, PRESETS, type Preset } from "@/lib/period"
import { resolveWeek } from "@/lib/report-periods"
import type { MisEngine, RLead, RStage } from "@/lib/reporting/engine"
import {
  dashboard,
  funnel,
  hrServicePerformance,
  incomeSummary,
  monthly,
  nonConversion,
  sourcePerformance,
  weekly,
} from "@/lib/reporting/reports"
import { can, type Role } from "@/lib/permissions"
import { bdReceived, combinedMoney } from "./bd-money"
import { bdRecordHref, links } from "./links"
import { isGenericBdMoneySearch } from "./planner"
import type { AssistantLink, Plan, RecordCard } from "./schema"

export type Retrieval = {
  facts: Record<string, unknown>
  records: RecordCard[]
  links: AssistantLink[]
  total?: number
  summary: string
}

const MAX_RECORDS = 10

// ───────────────────────────── helpers

/** Database text is untrusted: strip control characters, collapse whitespace, cap the length. */
export function clean(v: unknown, max = 160): string {
  const t = String(v ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

const has = (v: unknown) => v !== null && v !== undefined && v !== ""

type Period = { preset: Preset; range: Range; label: string }

const PERIOD_LABEL = new Map<string, string>(PRESETS.map((p) => [p.value, p.label]))

/** Plan period → concrete range. null = all time (no period filter). */
export function resolvePeriod(plan: Plan, m: MisEngine, fallback: Preset | null): Period | null {
  const { weekStartDay, fyStartMonth } = m.settings
  if (plan.from && plan.to && plan.from <= plan.to) {
    const range = { from: plan.from, to: plan.to }
    return { preset: "custom", range, label: formatRangeShort(range) }
  }
  const p = plan.period
  if (p === "all_time") return null
  if (p === "today" || p === "yesterday") {
    const day = p === "today" ? m.today : addDays(m.today, -1)
    return { preset: "custom", range: { from: day, to: day }, label: `${p} (${formatDate(day)})` }
  }
  const preset = (p ?? fallback) as Preset | null
  if (!preset) return null
  const range = presetRange(preset, m.today, weekStartDay, fyStartMonth)
  return { preset, range, label: `${PERIOD_LABEL.get(preset) ?? preset} (${formatRangeShort(range)})` }
}

/** Stages whose label / key / report label match the requested stage text. "Joined" also matches won stages. */
export function matchStages(m: MisEngine, types: readonly LeadType[], text: string): RStage[] {
  const q = normaliseKey(text)
  if (!q) return []
  const all = m.stages.filter((st) => types.includes(st.leadType))
  const norm = (st: RStage) => [st.label, st.key.replace(/_/g, " "), st.reportLabel ?? ""].map(normaliseKey).filter(Boolean)
  let hits = all.filter((st) => norm(st).some((n) => n === q))
  if (!hits.length) hits = all.filter((st) => norm(st).some((n) => n.includes(q) || q.includes(n)))
  if (!hits.length && /^(join|placed|won|convert)/.test(q)) hits = all.filter((st) => st.category === "won")
  return hits
}

const TONE = { won: "success", lost: "destructive", on_hold: "warning", open: "outline" } as const

function leadFields(l: RLead): RecordCard["fields"] {
  const f: [string, unknown][] = [
    ["Enquiry date", formatDate(l.enquiryDate)],
    [
      "Source",
      l.sourceName && l.sourceName !== PLATFORM_LABEL[l.platform]
        ? `${PLATFORM_LABEL[l.platform]} · ${l.sourceName}`
        : PLATFORM_LABEL[l.platform],
    ],
    [
      l.type === "candidate" ? "Job role" : l.type === "employer" ? "Positions" : "Service",
      l.type === "candidate" ? l.jobRole : l.type === "employer" ? l.positionsRequired : l.serviceType,
    ],
    ["Location", l.location],
    ["Assigned to", l.assignedTo],
  ]
  return f.filter(([, v]) => has(v)).map(([label, value]) => ({ label, value: clean(value, 120) }))
}

function leadCard(m: MisEngine, l: RLead): RecordCard {
  const st = m.currentStage(l)
  return {
    kind: l.type,
    id: l.id,
    title: clean(l.name, 160) || "(no name)",
    subtitle: [LEAD_TYPE_LABEL[l.type], l.externalId ? `CRM ID ${clean(l.externalId, 40)}` : null].filter(Boolean).join(" · "),
    status: st ? { label: clean(st.label, 60), tone: TONE[st.category] } : undefined,
    fields: leadFields(l),
    link: { label: `View complete ${LEAD_TYPE_LABEL[l.type].toLowerCase()} record`, href: links.lead(l.type, l.id) },
  }
}

/** Compact lead facts for the model. */
function leadFact(m: MisEngine, l: RLead) {
  const st = m.currentStage(l)
  return {
    type: LEAD_TYPE_LABEL[l.type],
    name: clean(l.name),
    crmId: l.externalId ? clean(l.externalId, 40) : undefined,
    enquiryDate: l.enquiryDate,
    source:
      PLATFORM_LABEL[l.platform] + (l.sourceName && l.sourceName !== PLATFORM_LABEL[l.platform] ? ` (${clean(l.sourceName, 60)})` : ""),
    currentStage: st ? clean(st.label, 60) : undefined,
    jobRole: has(l.jobRole) ? clean(l.jobRole, 80) : undefined,
    positionsRequired: l.positionsRequired ?? undefined,
    serviceType: has(l.serviceType) ? clean(l.serviceType, 80) : undefined,
    location: has(l.location) ? clean(l.location, 80) : undefined,
    assignedTo: has(l.assignedTo) ? clean(l.assignedTo, 80) : undefined,
  }
}

const byEnquiryDesc = (a: RLead, b: RLead) => (a.enquiryDate < b.enquiryDate ? 1 : a.enquiryDate > b.enquiryDate ? -1 : 0)

function escapeLike(v: string) {
  return v.replace(/[\\%_]/g, (c) => `\\${c}`)
}

// ───────────────────────────── find (name / CRM ID search)
const NAME_FILLER =
  /^(?:please|show|find|search|give|tell|get|the|all|for|and|about|details?|full|complete|record|records|info|information|contact|phone|number|email|stage|status|what|which|who|where|when|named|called|candidates?|employers?|leads?|mr|mrs|ms|dr)\.?$/i

async function find(db: DbOrTx, m: MisEngine, plan: Plan): Promise<Retrieval> {
  const search = clean(plan.search ?? "", 100)
  if (!search)
    return {
      facts: { note: "No name or ID was given to search for." },
      records: [],
      links: [],
      summary: "Please tell me the name or CRM ID you are looking for.",
    }
  const typeFilter = plan.leadType ? inArray(s.leads.leadType, [plan.leadType]) : undefined
  const matchAll = (term: string): SQL => {
    const p = `%${escapeLike(term)}%`
    return or(ilike(s.leads.name, p), ilike(s.leads.contactPerson, p), ilike(s.leads.externalId, p))!
  }
  const run = (cond: SQL) =>
    db
      .select({ id: s.leads.id })
      .from(s.leads)
      .where(and(cond, isNull(s.leads.archivedAt), typeFilter))
      .orderBy(desc(s.leads.enquiryDate))
      .limit(MAX_RECORDS + 1)
  // The record that carries exactly this name (or CRM ID) is the one asked for, however many others contain it.
  const exactly = (column: typeof s.leads.name | typeof s.leads.externalId) =>
    sql`lower(regexp_replace(trim(${column}), '\\s+', ' ', 'g')) = ${search.toLowerCase()}`
  const namesOf = (found: { id: string }[]) =>
    [...new Set(found.map((r) => m.leadById.get(r.id)?.name).filter((n): n is string => !!n))].slice(0, 3).map((n) => clean(n, 80))
  let similar: string[] = []
  let rows = await run(or(exactly(s.leads.name), exactly(s.leads.externalId))!)
  if (rows.length) {
    const ids = new Set(rows.map((r) => r.id))
    similar = namesOf((await run(matchAll(search))).filter((r) => !ids.has(r.id)))
  } else rows = await run(matchAll(search))
  const tokens = search.split(/\s+/).filter((t) => t.length >= 2)
  if (!rows.length && tokens.length > 1) rows = await run(and(...tokens.map(matchAll))!)
  // Filler words round a single name ("give ne all details of rohan") leave one word to look for. Two or more are a full name: someone
  // who shares only one of them is another person and is never given as the answer, only named as similar.
  const words = tokens.filter((t) => t.length >= 3 && !NAME_FILLER.test(t))
  if (!rows.length && words.length === 1 && tokens.length > 1) rows = await run(matchAll(words[0]))
  if (!rows.length && words.length > 1) similar = namesOf(await run(or(...words.map(matchAll))!))

  const matches = rows.map((r) => m.leadById.get(r.id)).filter((l): l is RLead => !!l)
  if (!matches.length) {
    return {
      facts: { search, matches: [], similarNames: similar.length ? similar : undefined },
      records: [],
      links: [],
      total: 0,
      summary:
        `I couldn't find a matching record in the available MIS data for "${search}"${plan.leadType ? ` among ${LEAD_TYPE_LABEL[plan.leadType].toLowerCase()} records` : ""}.` +
        (similar.length ? ` Similar names, which are different records: ${similar.join(", ")}.` : ""),
    }
  }
  const shown = matches.slice(0, MAX_RECORDS)
  // Full details (and stage history) only when the answer is about a few specific records.
  const detailed = shown.length <= 3 ? shown : []
  const full = detailed.length
    ? await db
        .select()
        .from(s.leads)
        .where(
          inArray(
            s.leads.id,
            detailed.map((l) => l.id),
          ),
        )
    : []
  const hr = detailed.length
    ? await db
        .select()
        .from(s.hrServiceLeads)
        .where(
          inArray(
            s.hrServiceLeads.leadId,
            detailed.map((l) => l.id),
          ),
        )
    : []
  const facts = shown.map((l) => {
    const base: Record<string, unknown> = leadFact(m, l)
    const row = full.find((r) => r.id === l.id)
    if (row) {
      const h = hr.find((x) => x.leadId === l.id)
      const extra: Record<string, unknown> = {
        contactPerson: row.contactPerson,
        feeDiscussion: row.feeDiscussion,
        paymentModel: row.paymentModel,
        recruitmentStatus: row.recruitmentStatus,
        placementStatus: row.placementStatus,
        nextFollowUp: row.nextFollowUpDate ?? h?.followUpDate,
        lastContacted: row.lastContactedDate,
        nonConversionReason: row.nonConversionReason,
        consultationDate: h?.consultationDate,
        proposalDate: h?.proposalDate,
        agreementDate: h?.agreementDate,
        conversionStatus: h?.conversionStatus,
        milestoneDates: Object.fromEntries(
          Object.entries(row.milestoneDates ?? {})
            .slice(0, 12)
            .map(([k, v]) => [clean(k, 40), clean(v, 20)]),
        ),
      }
      if (plan.contact) Object.assign(extra, { phone: row.phone, email: row.email })
      for (const [k, v] of Object.entries(extra))
        if (has(v) && !(typeof v === "object" && !Object.keys(v as object).length)) base[k] = typeof v === "string" ? clean(v) : v
      base.stageHistory = (m.datedEvents.get(l.id) ?? []).map((e) => ({
        stage: clean(e.stage.label, 60),
        date: e.date,
        ...(e.undone ? { note: "moved out again later, not counted in the reports" } : {}),
        ...(e.source === "inferred" ? { inferred: true, note: "passed through, not recorded" } : {}),
        ...((e.source === "observed" || e.source === "inferred") && e.observedFrom ? { between: `${e.observedFrom} and ${e.date}` } : {}),
      }))
    }
    return base
  })
  const total = matches.length > MAX_RECORDS ? `more than ${MAX_RECORDS}` : matches.length
  return {
    facts: {
      search,
      matchCount: total,
      matches: facts,
      otherRecordsWithSimilarNames: similar.length ? similar : undefined,
      note: shown.length > 1 ? "Several records match. They are separate records – never merge them." : undefined,
    },
    records: shown.map((l) => leadCard(m, l)),
    links: [],
    total: matches.length,
    summary:
      shown.length === 1
        ? `I found ${clean(shown[0].name)} in ${LEAD_TYPE_LABEL[shown[0].type]} leads. Current stage: ${m.currentStage(shown[0])?.label ?? "unknown"}.${
            plan.contact ? ` Phone: ${clean(full[0]?.phone, 40) || "not recorded"}. Email: ${clean(full[0]?.email, 120) || "not recorded"}.` : ""
          }${similar.length ? ` Similar names, which are different records: ${similar.join(", ")}.` : ""}`
        : `I found ${total} matching records for "${search}".`,
  }
}

// ───────────────────────────── list (filters)
/**
 * The same leads counted by enquiry date, each figure under its own name, and a sentence that says which one it is: a total and today's
 * number were once given as one unlabelled "2".
 */
function enquiryCounts(m: MisEngine, types: readonly LeadType[], platform: RLead["platform"] | null, period: Period | null) {
  const dated = (range: Range) => types.reduce((n, t) => n + m.enquiries(range, { type: t, platform }).length, 0)
  const total = types.reduce((n, t) => n + m.leadsOf({ type: t, platform }).length, 0)
  const today = dated({ from: m.today, to: m.today })
  const inPeriod = period ? dated(period.range) : null
  const noun = (n: number) =>
    `${types.length === 1 ? { candidate: "candidate", employer: "employer", hr_service: "HR service" }[types[0]] : "lead"} ${n === 1 ? "enquiry" : "enquiries"}${platform ? ` from ${PLATFORM_LABEL[platform]}` : ""}`
  const all = `${formatInt(total)} ${noun(total)} in total (any enquiry date).`
  // The number on the dashboard for the financial year, so the two can be compared.
  const onDashboard = presetRange("fytd", m.today, m.settings.weekStartDay, m.settings.fyStartMonth)
  const forDashboard = platform ? "" : ` ${formatInt(dated(onDashboard))} in the financial year to date, as on the dashboard for that period.`
  const isToday = period?.range.from === m.today && period.range.to === m.today
  const forToday = `${formatInt(today)} dated today (${formatDate(m.today)}).`
  return {
    total,
    facts: {
      totalAnyEnquiryDate: total,
      datedToday: today,
      datedThisMonth: dated({ from: monthStart(m.today), to: m.today }),
      ...(period ? { requestedPeriod: period.label, datedInRequestedPeriod: inPeriod } : {}),
    },
    summary:
      period === null
        ? `${all} ${forToday}${forDashboard}`
        : isToday
          ? `${formatInt(today)} ${noun(today)} dated today (${formatDate(m.today)}). ${formatInt(total)} in total (any enquiry date).`
          : `${formatInt(inPeriod)} ${noun(inPeriod!)} dated in ${period.label}. ${formatInt(total)} in total (any enquiry date).`,
  }
}

function list(m: MisEngine, plan: Plan): Retrieval {
  const types = plan.leadType ? [plan.leadType] : LEAD_TYPES
  const platform = plan.platform ?? null
  const period = resolvePeriod(plan, m, null)
  const stages = plan.stage ? matchStages(m, types, plan.stage) : []
  if (plan.stage && !stages.length) {
    const valid = m.stages.filter((st) => types.includes(st.leadType) && st.isActive).map((st) => st.label)
    return {
      facts: { note: `No stage called "${clean(plan.stage, 60)}" exists.`, validStages: [...new Set(valid)] },
      records: [],
      links: [],
      total: 0,
      summary: `I couldn't find a stage called "${clean(plan.stage, 60)}".`,
    }
  }
  let leads: RLead[]
  let basis: string
  if (stages.length && period) {
    const seen = new Map<string, RLead>()
    for (const st of stages) for (const l of m.reached(period.range, st, { platform })) seen.set(l.id, l)
    leads = [...seen.values()]
    basis = `Leads that first reached ${stages.map((x) => x.label).join(" / ")} (or a later stage) during ${period.label}, using the MIS first-reach rule.`
  } else if (stages.length) {
    const ids = new Set(stages.map((x) => x.id))
    leads = m.leadsOf({ platform }).filter((l) => ids.has(l.stageId))
    basis = `Leads whose current stage is ${stages.map((x) => x.label).join(" / ")} (latest imported data).`
  } else if (period) {
    leads = types.flatMap((t) => m.enquiries(period.range, { type: t, platform }))
    basis = `Leads with an enquiry date in ${period.label}.`
  } else {
    leads = types.flatMap((t) => m.leadsOf({ type: t, platform }))
    basis = "All leads (any enquiry date)."
  }
  leads.sort(byEnquiryDesc)
  const shown = leads.slice(0, MAX_RECORDS)
  const counts = stages.length ? null : enquiryCounts(m, types, platform, period)
  const bySource = Object.fromEntries(PLATFORMS.map((p) => [PLATFORM_LABEL[p], leads.filter((l) => l.platform === p).length]))
  const byType = Object.fromEntries(types.map((t) => [LEAD_TYPE_LABEL[t], leads.filter((l) => l.type === t).length]))
  const linkPeriod = period ? { preset: period.preset, range: period.range } : null
  return {
    facts: {
      filters: {
        leadType: types.map((t) => LEAD_TYPE_LABEL[t]),
        source: platform ? PLATFORM_LABEL[platform] : "any",
        stage: stages.map((x) => x.label),
        period: period?.label ?? "all time",
      },
      basis,
      total: leads.length,
      counts: counts?.facts,
      bySource,
      byType: types.length > 1 ? byType : undefined,
      firstRecords: shown.map((l) => leadFact(m, l)),
      note: leads.length > shown.length ? `Only the ${shown.length} most recent are listed; the page link shows all.` : undefined,
    },
    records: shown.map((l) => leadCard(m, l)),
    links: types.map((t) => ({ label: `Open ${LEAD_TYPE_LABEL[t]} leads`, href: links.leadModule(t, linkPeriod) })),
    total: leads.length,
    summary: counts?.total
      ? counts.summary
      : leads.length
      ? `${formatInt(leads.length)} matching ${leads.length === 1 ? "lead" : "leads"}. ${basis}`
      : stages.length
        ? `0 matching leads. ${basis}`
        : "I couldn't find a matching record in the available MIS data.",
  }
}

// ───────────────────────────── reports
function pipeline(m: MisEngine, plan: Plan): Retrieval {
  const period = resolvePeriod(plan, m, "this_month") ?? allTime(m)
  const types = plan.leadType ? [plan.leadType] : LEAD_TYPES
  const funnels = types.map((t) => {
    const f = funnel(m, period.range, t, { platform: plan.platform ?? null })
    const won = m.wonStage(t)
    return {
      type: LEAD_TYPE_LABEL[t],
      enquiries: f.enquiries,
      stagesReached: f.rows.map((r) => ({
        stage: r.label,
        total: r.total,
        google: r.google,
        meta: r.meta,
        other: r.other,
        pctOfEnquiries: formatPct(r.pctOfEnquiries),
      })),
      lost: f.lost,
      openNow: f.open,
      finalStage: won ? won.label : undefined,
    }
  })
  const stages = plan.stage ? matchStages(m, types, plan.stage) : []
  const highlight = stages
    .filter((st) => st.rank)
    .map((st) => {
      const reached = m.reached(period.range, st, { platform: plan.platform ?? null })
      return {
        type: LEAD_TYPE_LABEL[st.leadType],
        stage: st.label,
        total: reached.length,
        ...Object.fromEntries(PLATFORMS.map((p) => [PLATFORM_LABEL[p], reached.filter((l) => l.platform === p).length])),
      }
    })
  const lp = { preset: period.preset, range: period.range }
  return {
    facts: {
      period: period.label,
      source: plan.platform ? PLATFORM_LABEL[plan.platform] : "all sources",
      requestedStage: highlight.length ? highlight : undefined,
      funnels,
      rule: "Funnel rows are one cohort: of the enquiries dated in the period, how many had reached each stage by the period end. A requested stage total counts leads that first reached it in the period.",
    },
    records: [],
    links: [
      ...types.map((t) => ({ label: `Open ${LEAD_TYPE_LABEL[t]} report`, href: links.leadModule(t, lp) })),
      { label: "Open dashboard", href: links.dashboard(lp) },
    ].slice(0, 4),
    summary: highlight.length
      ? highlight.map((h) => `${h.type}: ${formatInt(h.total)} reached ${h.stage} in ${period.label}.`).join(" ")
      : funnels
          .map((f, i) => {
            // The list page can show more than the period holds; give both figures so the answer never looks out of date.
            const all = m.leadsOf({ type: types[i], platform: plan.platform ?? null }).length
            const rest = all > f.enquiries.total ? ` (${formatInt(all)} in total, any enquiry date)` : ""
            return `${f.type}: ${formatInt(f.enquiries.total)} enquiries in ${period.label}${rest}.`
          })
          .join(" "),
  }
}

function allTime(m: MisEngine): Period {
  const range = presetRange("last_12_months", m.today, m.settings.weekStartDay, m.settings.fyStartMonth)
  return { preset: "last_12_months", range, label: `Last 12 months (${formatRangeShort(range)})` }
}

export type AssistantViewer = { id: string; role: Role; /** BD module/profile in scope for this viewer (route checks); undefined = role check only. */ bdAllowed?: boolean }

/**
 * Business Development invoice outstanding: every issued invoice with a balance still to collect
 * (amount minus allocations from non-archived payments dated up to today, per-invoice floor at
 * zero), whether it is untouched, overdue or partially paid. The stored status is always
 * "Issued" — there is no stored "Unpaid" status to filter on, so the balance itself decides;
 * only draft/cancelled/void invoices (never issued to the client) and archived
 * invoice/company/work-order rows are excluded. Employees only their own work. This is a
 * DIFFERENT ledger from recruitment-income outstanding: the two figures legitimately differ
 * and must never be presented as one number.
 */
async function bdInvoiceOutstanding(db: DbOrTx, m: MisEngine, viewer?: AssistantViewer) {
  if (!viewer || !can(viewer.role, "bd:view") || viewer.bdAllowed === false) return null
  const employeeScope = viewer.role === "employee" ? sql`AND w.assignee_id = ${viewer.id}` : sql``
  const res = await db.execute(sql`
    SELECT i.currency AS currency,
           coalesce(sum(greatest(i.amount_minor - coalesce(net.allocated, 0), 0)), 0)::bigint AS outstanding_minor,
           count(*) FILTER (WHERE i.amount_minor - coalesce(net.allocated, 0) > 0)::int AS unpaid_invoices
    FROM bd_invoices i
    JOIN bd_companies c ON c.id = i.company_id AND c.archived_at IS NULL
    JOIN bd_work_orders w ON w.id = i.work_order_id AND w.archived_at IS NULL
    LEFT JOIN (
      SELECT a.invoice_id, sum(CASE WHEN a.reverses_allocation_id IS NULL THEN a.amount_minor ELSE -a.amount_minor END) AS allocated
      FROM bd_payment_allocations a
      JOIN bd_payments p ON p.id = a.payment_id AND p.archived_at IS NULL AND p.payment_date <= ${m.today}
      GROUP BY a.invoice_id
    ) net ON net.invoice_id = i.id
    WHERE i.archived_at IS NULL
      AND lower(trim(i.status)) NOT IN ('draft', 'cancelled', 'canceled', 'void', 'voided') ${employeeScope}
    GROUP BY i.currency
    ORDER BY i.currency`)
  const rows = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as {
    currency: string
    outstanding_minor: string | number
    unpaid_invoices: number
  }[]
  // No invoices at all (e.g. a fresh database) is still a figure — ₹0 in the base currency —
  // never an empty list the answer can silently drop or the model can fill in.
  if (!rows.length) {
    const currency = m.settings.baseCurrency || "INR"
    return [{ currency, outstanding: formatMoney(0, currency), unpaidInvoices: 0 }]
  }
  return rows.map((r) => ({
    currency: r.currency,
    outstanding: formatMoney(Number(r.outstanding_minor) / 100, r.currency),
    unpaidInvoices: Number(r.unpaid_invoices),
  }))
}


const BD_ENTITY = {
  company: { label: "BD company", plural: "BD companies", href: "/dashboard/companies", recordKind: "bd_company" },
  enquiry: { label: "BD enquiry", plural: "BD enquiries", href: "/dashboard/enquiries", recordKind: "bd_enquiry" },
  quotation: { label: "BD quotation", plural: "BD quotations", href: "/dashboard/quotations", recordKind: "bd_quotation" },
  work_order: { label: "BD work order", plural: "BD work orders", href: "/dashboard/work", recordKind: "bd_work_order" },
  invoice: { label: "BD invoice", plural: "BD invoices", href: "/dashboard/invoices", recordKind: "bd_invoice" },
  payment: { label: "BD payment", plural: "BD payments", href: "/dashboard/payments", recordKind: "bd_payment" },
} as const

type BdRow = {
  id: string
  title: string
  company: string | null
  status: string | null
  date: string | null
  amount_minor: string | number | null
  currency: string | null
  extra: string | null
  outstanding_minor: string | number | null
  total_count: string | number
}

/**
 * Business Development lookup: exactly the entity the plan names (company / enquiry / quotation /
 * work order / invoice / payment), from the BD tables only — never a recruitment lead or a
 * recruitment-income entry. Archived rows (and rows under an archived company) are excluded, and
 * employees only see their own assigned chain, matching the BD list pages. The summary is a
 * complete deterministic answer on its own, so a busy/unavailable model still leaves the user
 * with the actual records instead of a dead end.
 */
async function bdLookup(db: DbOrTx, m: MisEngine, plan: Plan, viewer?: AssistantViewer): Promise<Retrieval> {
  const kind = plan.bdKind ?? "company"
  const entity = BD_ENTITY[kind]
  if (!viewer || !can(viewer.role, "bd:view") || viewer.bdAllowed === false)
    return {
      facts: { entity: entity.label, available: false, note: "Business Development data is not available to this user." },
      records: [],
      links: [],
      total: 0,
      summary: "That Business Development information isn't available to your role or for this organisation.",
    }
  const employee = viewer.role === "employee"
  const me = viewer.id
  const search = clean(plan.search ?? "", 100)
  // The model sometimes puts scope/filter words in "search" ("BD", "total outstanding",
  // "awaiting payment", "Acme outstanding"): those are not names, and matching them literally
  // empties the lookup. A wholly generic search becomes the filter it names; generic words at
  // either edge of a real name are dropped ("Acme BD Ltd" keeps its middle "BD").
  // "Partially paid" alone is the computed display status and stays a status search.
  let textSearch = search
  let bdFilter = plan.bdFilter
  if (/^partial(ly)? paid$/i.test(search)) {
    textSearch = "Partially paid"
    bdFilter ??= "unpaid"
  } else if (search && isGenericBdMoneySearch(search)) {
    const s = search.toLowerCase()
    bdFilter ??= /\boverdue\b/.test(s)
      ? "overdue"
      : /\b(unpaid|outstanding|awaiting|waiting|receivables?|dues|due)\b/.test(s) || /\bpending\b[^]*\b(payment|collection|amount)\b/.test(s)
        ? "unpaid"
        : /\bpending\b/.test(s)
          ? "pending"
          : undefined
    textSearch = ""
  } else if (search && kind === "invoice") {
    const edge = new Set([
      "bd", "business", "development", "total", "outstanding", "unpaid", "overdue", "awaiting",
      "waiting", "pending", "payment", "payments", "collection", "due", "balance", "amount",
      "invoice", "invoices", "bill", "bills", "issued", "partial", "partially", "paid",
      "receivable", "receivables", "dues",
    ])
    const tokens = search.split(/\s+/)
    const bare = (t: string) => t.toLowerCase().replace(/[^a-z]/g, "")
    if (tokens.some((t) => ["partial", "partially"].includes(bare(t)))) bdFilter ??= "unpaid"
    while (tokens.length > 1 && edge.has(bare(tokens[0]))) tokens.shift()
    while (tokens.length > 1 && edge.has(bare(tokens.at(-1)!))) tokens.pop()
    textSearch = tokens.join(" ")
    if (isGenericBdMoneySearch(textSearch)) textSearch = ""
  }
  const pattern = `%${escapeLike(textSearch)}%`
  const period = resolvePeriod(plan, m, null)

  // Fixed table/column fragments per entity (never model-written); values stay parameterised.
  const from = {
    company: sql`bd_companies x`,
    enquiry: sql`bd_enquiries x JOIN bd_companies c ON c.id = x.company_id AND c.archived_at IS NULL`,
    quotation: sql`bd_quotations x JOIN bd_companies c ON c.id = x.company_id AND c.archived_at IS NULL JOIN bd_enquiries e ON e.id = x.enquiry_id AND e.archived_at IS NULL`,
    work_order: sql`bd_work_orders x JOIN bd_companies c ON c.id = x.company_id AND c.archived_at IS NULL`,
    invoice: sql`bd_invoices x JOIN bd_companies c ON c.id = x.company_id AND c.archived_at IS NULL JOIN bd_work_orders w ON w.id = x.work_order_id AND w.archived_at IS NULL`,
    payment: sql`bd_payments x JOIN bd_companies c ON c.id = x.company_id AND c.archived_at IS NULL`,
  }[kind]
  const title = {
    company: sql`x.name`,
    enquiry: sql`coalesce(nullif(x.description, ''), 'Enquiry')`,
    quotation: sql`x.quote_number`,
    work_order: sql`x.order_number`,
    invoice: sql`x.invoice_number`,
    payment: sql`coalesce(nullif(x.reference, ''), 'Payment')`,
  }[kind]
  const company = kind === "company" ? sql`NULL::text` : sql`c.name`
  const status = {
    company: sql`NULL::text`,
    enquiry: sql`x.status`,
    quotation: sql`x.status`,
    work_order: sql`x.status`,
    invoice: sql`x.status`,
    payment: sql`CASE WHEN x.reverses_payment_id IS NOT NULL THEN 'Reversal' ELSE x.method END`,
  }[kind]
  const date = {
    company: sql`x.created_at::date::text`,
    enquiry: sql`x.enquiry_date::text`,
    quotation: sql`x.quote_date::text`,
    work_order: sql`coalesce(x.start_date, x.created_at::date)::text`,
    invoice: sql`x.invoice_date::text`,
    payment: sql`x.payment_date::text`,
  }[kind]
  const amount = {
    company: sql`NULL::bigint`,
    enquiry: sql`NULL::bigint`,
    quotation: sql`x.amount_minor`,
    work_order: sql`x.agreed_amount_minor`,
    invoice: sql`x.amount_minor`,
    payment: sql`x.amount_minor`,
  }[kind]
  const currency = kind === "company" || kind === "enquiry" ? sql`NULL::text` : sql`x.currency`
  const extra = {
    company: sql`x.industry`,
    enquiry: sql`x.priority`,
    quotation: sql`x.description`,
    work_order: sql`x.description`,
    invoice: sql`CASE WHEN x.due_date IS NOT NULL THEN 'Due ' || to_char(x.due_date, 'DD/MM/YYYY') END`,
    payment: sql`x.method`,
  }[kind]
  const allocated =
    kind === "invoice"
      ? sql`coalesce((SELECT sum(CASE WHEN a.reverses_allocation_id IS NULL THEN a.amount_minor ELSE -a.amount_minor END) FROM bd_payment_allocations a JOIN bd_payments p ON p.id = a.payment_id AND p.archived_at IS NULL AND p.payment_date <= ${m.today} WHERE a.invoice_id = x.id), 0)`
      : sql`0::bigint`
  const outstanding = kind === "invoice" ? sql`greatest(x.amount_minor - (${allocated}), 0)` : sql`NULL::bigint`
  // A fully paid invoice shows "Paid" (computed from allocations, exactly like the Invoices
  // register) — never the stored "Issued" status with a zero outstanding balance beside it.
  // Draft/cancelled/void invoices were never issued, so they keep that stored label instead of
  // being dressed up as "Outstanding".
  const displayStatus =
    kind === "invoice"
      ? sql`CASE WHEN lower(trim(x.status)) IN ('draft', 'cancelled', 'canceled', 'void', 'voided') THEN x.status WHEN x.amount_minor - (${allocated}) <= 0 THEN 'Paid' WHEN (${allocated}) > 0 THEN 'Partially paid' WHEN x.due_date IS NOT NULL AND x.due_date < ${m.today} THEN 'Overdue' ELSE 'Outstanding' END`
      : status
  const scope = !employee
    ? sql``
    : {
        company: sql`AND EXISTS (SELECT 1 FROM bd_enquiries e WHERE e.company_id = x.id AND e.assignee_id = ${me} AND e.archived_at IS NULL)`,
        enquiry: sql`AND x.assignee_id = ${me}`,
        quotation: sql`AND e.assignee_id = ${me}`,
        work_order: sql`AND x.assignee_id = ${me}`,
        invoice: sql`AND w.assignee_id = ${me}`,
        payment: sql`AND EXISTS (SELECT 1 FROM bd_payment_allocations a JOIN bd_invoices i ON i.id = a.invoice_id AND i.archived_at IS NULL JOIN bd_work_orders w ON w.id = i.work_order_id AND w.archived_at IS NULL WHERE a.payment_id = x.id AND w.assignee_id = ${me})`,
      }[kind]
  const searchCond = textSearch
    ? sql`AND ((${title}) ILIKE ${pattern} OR (${company}) ILIKE ${pattern} OR (${extra}) ILIKE ${pattern} OR (${displayStatus}) ILIKE ${pattern})`
    : sql``
  // Outstanding/awaiting = an issued invoice whose balance is still > 0 (untouched, overdue or
  // partially paid alike). The stored status is "Issued", never "Unpaid", so filtering on a
  // status label empties the list; only draft/cancelled/void are excluded by status.
  const unpaidCond =
    kind === "invoice" && bdFilter
      ? sql`AND (${outstanding}) > 0 AND lower(trim(x.status)) NOT IN ('draft', 'cancelled', 'canceled', 'void', 'voided') ${bdFilter === "overdue" ? sql`AND x.due_date IS NOT NULL AND x.due_date < ${m.today}` : sql``}`
      : bdFilter === "pending"
        ? sql`AND (${status}) IN ('Draft', 'Sent', 'New', 'In Progress', 'Issued', 'Pending')`
        : sql``
  const periodCond = period ? sql`AND (${date})::date BETWEEN ${period.range.from} AND ${period.range.to}` : sql``
  const where = sql`x.archived_at IS NULL ${scope} ${searchCond} ${unpaidCond} ${periodCond}`

  const res = await db.execute(sql`
    SELECT x.id AS id, (${title}) AS title, (${company}) AS company, (${displayStatus}) AS status, (${date}) AS date,
           (${amount}) AS amount_minor, (${currency}) AS currency, (${extra}) AS extra,
           (${outstanding}) AS outstanding_minor, count(*) OVER () AS total_count
    FROM ${from}
    WHERE ${where}
    ORDER BY (lower(trim(${title})) = ${textSearch.toLowerCase()}) DESC, (${date}) DESC NULLS LAST, x.id
    LIMIT ${MAX_RECORDS}`)
  let rows = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as BdRow[]
  let total = rows.length ? Number(rows[0].total_count) : 0
  // The document with exactly this number is the one asked for: INV-1 is not INV-10.
  const exact = textSearch ? rows.filter((r) => r.title.trim().toLowerCase() === textSearch.toLowerCase()) : []
  if (exact.length && kind !== "company" && kind !== "enquiry") {
    rows = exact
    total = exact.length
    if (exact.length === 1 && !bdFilter) return bdDocument(kind, exact[0], m)
  }
  // Exact outstanding total across ALL matching invoices (not just the page shown), per currency —
  // the deterministic answer must state the real total, never a sum of the first few rows.
  let outstandingTotals: { currency: string; outstanding: string; invoices: number }[] = []
  if (kind === "invoice" && bdFilter) {
    const agg = await db.execute(sql`
      SELECT x.currency AS currency, coalesce(sum(${outstanding}), 0)::bigint AS outstanding_minor, count(*)::int AS invoices
      FROM ${from} WHERE ${where} GROUP BY x.currency ORDER BY x.currency`)
    const aggRows = (Array.isArray(agg) ? agg : ((agg as { rows?: unknown[] }).rows ?? [])) as {
      currency: string
      outstanding_minor: string | number
      invoices: number
    }[]
    outstandingTotals = aggRows.map((r) => ({
      currency: r.currency,
      outstanding: formatMoney(Number(r.outstanding_minor) / 100, r.currency),
      invoices: Number(r.invoices),
    }))
    // Nothing awaiting payment is a real figure (₹0 across 0 invoices, e.g. a fresh database),
    // not an empty aggregate that leaves the answer with no number at all.
    if (!outstandingTotals.length) {
      const currency = m.settings.baseCurrency || "INR"
      outstandingTotals = [{ currency, outstanding: formatMoney(0, currency), invoices: 0 }]
    }
  }

  // "How much did Acme pay?": the sum of every matching payment, not the few listed below; a reversal takes its payment off again.
  let received = ""
  if (kind === "payment" && total) {
    const sum = await db.execute(sql`
      SELECT x.currency AS currency, coalesce(sum(CASE WHEN x.reverses_payment_id IS NULL THEN x.amount_minor ELSE -x.amount_minor END), 0)::bigint AS minor
      FROM ${from} WHERE ${where} GROUP BY x.currency ORDER BY x.currency`)
    const sums = (Array.isArray(sum) ? sum : (sum as { rows: unknown[] }).rows) as { currency: string; minor: string | number }[]
    received = sums.map((x) => formatMoney(Number(x.minor) / 100, x.currency)).join(" + ")
  }

  const money = (minor: string | number | null, cur: string | null) =>
    minor === null || !cur ? null : formatMoney(Number(minor) / 100, cur)
  const facts = rows.map((r) => ({
    entity: entity.label,
    title: clean(r.title),
    company: r.company ? clean(r.company) : undefined,
    status: r.status ? clean(r.status, 60) : undefined,
    date: r.date ?? undefined,
    amount: money(r.amount_minor, r.currency) ?? undefined,
    outstanding: money(r.outstanding_minor, r.currency) ?? undefined,
    detail: r.extra ? clean(r.extra, 120) : undefined,
  }))
  const records: RecordCard[] = rows.map((r) => ({
    kind: entity.recordKind,
    id: r.id,
    title: clean(r.title, 160) || entity.label,
    subtitle: [entity.label, r.company ? clean(r.company, 80) : null].filter(Boolean).join(" · "),
    status: r.status ? { label: clean(r.status, 60), tone: "outline" as const } : undefined,
    fields: [
      ...(r.company ? [{ label: "Company", value: clean(r.company, 120) }] : []),
      ...(r.date ? [{ label: "Date", value: formatDate(r.date) }] : []),
      ...(money(r.amount_minor, r.currency) ? [{ label: "Amount", value: money(r.amount_minor, r.currency)! }] : []),
      ...(money(r.outstanding_minor, r.currency) ? [{ label: "Outstanding", value: money(r.outstanding_minor, r.currency)! }] : []),
      ...(r.extra ? [{ label: "Detail", value: clean(r.extra, 120) }] : []),
    ].slice(0, 12),
    link: { label: `Open ${entity.label.toLowerCase()}`, href: bdRecordHref(kind, r.id) },
  }))
  // A number that no record carries exactly: say so before listing the ones that only contain it.
  const missed =
    !exact.length && kind !== "company" && kind !== "enquiry" && /\d/.test(textSearch) && !/\s/.test(textSearch)
      ? `There is no ${entity.label} numbered exactly "${textSearch}". `
      : ""
  const line = (f: (typeof facts)[number]) =>
    [f.title, f.company, f.amount, f.outstanding ? `outstanding ${f.outstanding}` : null, f.status, f.date ? formatDate(f.date) : null]
      .filter(Boolean)
      .join(" · ")
  return {
    facts: {
      entity: entity.label,
      search: textSearch || undefined,
      filter: bdFilter,
      period: period?.label,
      total,
      records: facts,
      ...(outstandingTotals.length ? { outstandingTotals, asOf: formatDate(m.today) } : {}),
      ...(received ? { totalReceivedLessReversals: received } : {}),
      note: `These are ${entity.plural} from Business Development only. Do not present them as recruitment leads or recruitment income, and do not substitute another BD entity for the one asked for.`,
    },
    records,
    links: [{ label: `Open ${entity.plural}`, href: entity.href }],
    total,
    summary: rows.length
      ? (outstandingTotals.length
          ? `Business Development invoices ${bdFilter === "overdue" ? "overdue" : "awaiting payment"}${textSearch ? ` for "${textSearch}"` : ""}: ${outstandingTotals
              .map((t) => `${t.outstanding} outstanding across ${formatInt(t.invoices)} invoice${t.invoices === 1 ? "" : "s"}`)
              .join(", ")} (as of ${formatDate(m.today)}). This is the BD ledger only, separate from recruitment income.\n`
          : "") +
        `${missed}${formatInt(total)} matching ${total === 1 ? entity.label : entity.plural}${textSearch ? ` for "${textSearch}"` : ""}${period ? ` in ${period.label}` : ""}${received ? `, ${received} received in all (less reversed payments)` : ""}:\n${facts.slice(0, 5).map((f) => `- ${line(f)}`).join("\n")}${total > 5 ? `\n… and ${formatInt(total - 5)} more in ${entity.plural}.` : ""}`
      : outstandingTotals.length
        ? `Business Development invoices ${bdFilter === "overdue" ? "overdue" : "awaiting payment"}${textSearch ? ` for "${textSearch}"` : ""}: ${outstandingTotals
            .map((t) => `${t.outstanding} outstanding across ${formatInt(t.invoices)} invoice${t.invoices === 1 ? "" : "s"}`)
            .join(", ")} (as of ${formatDate(m.today)}). This is the BD ledger only, separate from recruitment income.`
        : `I couldn't find a matching ${entity.label}${textSearch ? ` for "${textSearch}"` : ""} in the available Business Development data.`,
  }
}

/** One named quotation, work order, invoice or payment: its own figures in a sentence, a card and a link. */
function bdDocument(kind: "quotation" | "work_order" | "invoice" | "payment", r: BdRow, m: MisEngine): Retrieval {
  const entity = BD_ENTITY[kind]
  const cur = r.currency ?? (m.settings.baseCurrency || "INR")
  const money = (minor: number) => formatMoney(minor / 100, cur)
  const amount = Number(r.amount_minor ?? 0)
  const outstanding = Number(r.outstanding_minor ?? 0)
  const issued = kind === "invoice" && !/^(draft|cancell?ed|void(ed)?)$/i.test((r.status ?? "").trim())
  const title = clean(r.title, 160) || entity.label
  const date = r.date ? formatDate(r.date) : null
  const figures: [string, string][] = [
    [kind === "work_order" ? "Agreed amount" : "Amount", money(amount)],
    ...(issued
      ? ([
          ["Paid", money(amount - outstanding)],
          ["Outstanding", money(outstanding)],
        ] as [string, string][])
      : []),
  ]
  const more: [string, string][] = [
    ...(r.company ? [["Company", clean(r.company, 120)] as [string, string]] : []),
    ...(r.status && kind !== "payment" ? [["Status", clean(r.status, 60)] as [string, string]] : []),
    ...(date ? [["Date", date] as [string, string]] : []),
    ...(r.extra ? [[kind === "payment" ? "Method" : kind === "invoice" ? "Due date" : "Details", clean(r.extra, 120).replace(/^Due /, "")] as [string, string]] : []),
  ]
  const link = { label: kind === "payment" ? "Open payments" : `Open ${entity.label.replace("BD ", "")} ${clean(title, 40)}`, href: bdRecordHref(kind, r.id) }
  return {
    facts: { entity: entity.label, number: title, ...Object.fromEntries([...figures, ...more]) },
    records: [
      {
        kind: entity.recordKind,
        id: r.id,
        title,
        subtitle: [entity.label, r.company ? clean(r.company, 80) : null].filter(Boolean).join(" · "),
        status: r.status ? { label: clean(r.status, 60), tone: "outline" as const } : undefined,
        fields: [...figures, ...more].map(([label, value]) => ({ label, value })),
        link,
      },
    ],
    links: [{ label: `Open ${entity.plural}`, href: entity.href }],
    total: 1,
    summary: `**${entity.label} ${title}**\n${[...figures, ...more].map(([label, value]) => `- **${label}:** ${value}`).join("\n")}`,
  }
}

const BD_LEFT_OUT = "Business Development payments are not available to this user or organisation, so they are not included and there is no combined total."

/**
 * All money received in a range: recruitment income, BD payments and their sum per currency, as on the Income page. `null` payments: not
 * available to this viewer (employees see their own work only), or they could not be read; the sentence then says so instead of a 0.
 */
async function moneyIn(db: DbOrTx, m: MisEngine, range: Range, label: string, viewer?: AssistantViewer) {
  const base = m.settings.baseCurrency || "INR"
  const recruitment = m.currencies().map((currency) => ({ currency, amount: m.collected(range, null, currency) }))
  const recruitmentText = recruitment.map((c) => formatMoney(c.amount, c.currency)).join(" + ") || formatMoney(0, base)
  if (!viewer || viewer.role === "employee" || !can(viewer.role, "bd:view") || viewer.bdAllowed === false)
    return { facts: { period: label, recruitmentIncomeCollected: recruitmentText, note: BD_LEFT_OUT }, text: "" }
  const rows = await bdReceived(db, [range]).then((r) => r[0], () => null)
  if (!rows)
    return {
      facts: { period: label, recruitmentIncomeCollected: recruitmentText, note: "Business Development payments could not be read just now. Say so; never report them as 0." },
      text: " Business Development payments could not be read just now, so they are not included.",
    }
  const bd = rows.filter((x) => x.minor).map((x) => formatMoney(x.minor / 100, x.currency)).join(" + ") || formatMoney(0, base)
  const both = combinedMoney(recruitment, rows, base)
  return {
    facts: {
      period: label,
      recruitmentIncomeCollected: recruitmentText,
      businessDevelopmentPaymentsReceived: bd,
      combined: both,
      note: "Two ledgers; the combined total is already added up here, per currency. Give all three with the period.",
    },
    text: ` Business Development payments received for ${label} (separate ledger, less reversed payments): ${bd}. Combined income (recruitment + BD) for ${label}: ${both}.`,
  }
}

async function income(db: DbOrTx, m: MisEngine, plan: Plan, viewer?: AssistantViewer): Promise<Retrieval> {
  // "In total" is every payment so far, not the last 12 months.
  const everything = plan.period === "all_time" && !(plan.from && plan.to)
  const period: Period = (!everything && resolvePeriod(plan, m, "this_month")) || {
    preset: "custom",
    range: { from: "1900-01-01", to: m.today },
    label: `all payment dates up to ${formatDate(m.today)}`,
  }
  const r = period.range
  const types = plan.leadType ? [plan.leadType] : null
  const sum = incomeSummary(m, r, types ?? undefined)
  const byCurrency = sum.byCurrency
    .filter((c) => c.collected || c.invoiced || c.target || c.expected || c.proposed || c.outstanding)
    .map((c) => ({
      currency: c.currency,
      collected: formatMoney(c.collected, c.currency),
      invoiced: formatMoney(c.invoiced, c.currency),
      expected: formatMoney(c.expected, c.currency),
      proposed: formatMoney(c.proposed, c.currency),
      outstanding: formatMoney(c.outstanding, c.currency),
      target: c.target ? formatMoney(c.target, c.currency) : "no target set",
      achievement: formatPct(c.achievement),
      byIncomeType: c.byType
        .filter((t) => !types || types.includes(t.type))
        .map((t) => ({
          type: t.label,
          collected: formatMoney(t.collected, c.currency),
          invoiced: formatMoney(t.invoiced, c.currency),
          target: t.target ? formatMoney(t.target, c.currency) : "—",
          achievement: formatPct(t.achievement),
        })),
    }))
  const entries = m.income
    .filter(
      (i) =>
        i.status !== "cancelled" &&
        (!types || types.includes(i.type)) &&
        (inRange(i.incomeDate, r) || inRange(i.invoiceDate, r) || m.paymentsOf(i.id).some((p) => inRange(p.date, r))),
    )
    .sort((a, b) => (a.incomeDate < b.incomeDate ? 1 : -1))
  const lp = everything ? null : { preset: period.preset, range: period.range }
  const records: RecordCard[] = entries.slice(0, 5).map((i) => {
    // Collected means payments received in the asked period (by payment date), not all-time payments.
    const pays = m.paymentsOf(i.id).filter((p) => inRange(p.date, r))
    const paid = pays.reduce((a, p) => a + p.amount, 0)
    const lead = i.relatedLeadId ? m.leadById.get(i.relatedLeadId) : undefined
    return {
      kind: "income",
      id: i.id,
      title: clean(i.externalId ?? i.id.slice(0, 8), 60),
      subtitle: INCOME_TYPE_LABEL[i.type],
      status: {
        label: INCOME_STATUS_LABEL[i.status],
        tone:
          i.status === "paid" ? "success" : i.status === "cancelled" ? "destructive" : i.status === "partly_paid" ? "warning" : "outline",
      },
      fields: [
        { label: "Amount", value: formatMoney(i.amount, i.currency) },
        { label: "Income date", value: formatDate(i.incomeDate) },
        ...(i.invoiceDate ? [{ label: "Invoice date", value: formatDate(i.invoiceDate) }] : []),
        { label: "Collected in period", value: formatMoney(paid, i.currency) },
        ...(pays.length
          ? [
              {
                label: "Last payment in period",
                value: formatDate(
                  pays
                    .map((p) => p.date)
                    .sort()
                    .at(-1),
                ),
              },
            ]
          : []),
        ...(lead ? [{ label: "Related to", value: clean(lead.name, 80) }] : []),
      ],
      link: { label: "Open in Income and targets", href: links.income(lp) },
    }
  })
  const bdOutstanding = await bdInvoiceOutstanding(db, m, viewer).catch(() => null)
  // Money of one lead type is recruitment income only.
  const all = types ? null : await moneyIn(db, m, r, period.label, viewer)
  const scope = types ? `${types.map((t) => INCOME_TYPE_LABEL[t]).join(", ")} income` : "Recruitment income"
  const outstandingAsOf = formatDate(m.refDate(r))
  // An empty ledger still gets its figure (₹0 in the base currency), so a deterministic
  // outstanding answer always states both ledgers instead of dropping one.
  const recruitmentOutstanding = byCurrency.length
    ? byCurrency.map((c) => ({ currency: c.currency, outstanding: c.outstanding }))
    : [{ currency: m.settings.baseCurrency || "INR", outstanding: formatMoney(0, m.settings.baseCurrency || "INR") }]
  return {
    facts: {
      period: period.label,
      scope: "byCurrency is recruitment income (Income and targets: candidates, employers and HR services). Business Development payments are a separate ledger: name the scope of every amount and never call one of them just \"income\".",
      byCurrency,
      collectedInAll: all?.facts,
      incomeEntriesInPeriod: entries.length,
      outstanding: {
        asOf: outstandingAsOf,
        recruitmentIncome: recruitmentOutstanding,
        businessDevelopmentInvoices: bdOutstanding,
        note: "Recruitment-income outstanding (Income and targets) and Business Development invoice outstanding (Invoices register) are separate ledgers. Report each under its own name; do not add them together or treat a difference between them as an error. BD outstanding is issued invoices with a balance above zero (including partially paid); draft, cancelled and archived records are excluded from both.",
      },
      dataAsOf: m.dataAsOf() ? formatDate(m.dataAsOf()) : null,
      rules: "Collected income = payments received, by payment date. Currencies are reported separately and never added together.",
    },
    records,
    links: [
      { label: "Open Income and targets", href: links.income(lp) },
      ...(bdOutstanding ? [{ label: "Open BD invoices", href: "/dashboard/invoices" }] : []),
    ],
    total: entries.length,
    summary:
      (plan.search ? `Income is not looked up by name here, so this is for the whole organisation and not only for “${clean(plan.search, 80)}”. ` : "") +
      (byCurrency.length
        ? `${scope} collected for ${period.label}: ${byCurrency.map((c) => c.collected).join(", ")}. Recruitment-income outstanding as of ${outstandingAsOf}: ${recruitmentOutstanding.map((c) => c.outstanding).join(", ")}.`
        : `No ${scope.replace(/^Recruitment/, "recruitment")} was recorded for ${period.label}. Recruitment-income outstanding as of ${outstandingAsOf}: ${recruitmentOutstanding.map((c) => c.outstanding).join(", ")}.`) +
      (all?.text ?? "") +
      (bdOutstanding?.length
        ? ` Business Development invoice outstanding (separate ledger): ${bdOutstanding.map((c) => c.outstanding).join(", ")}.`
        : ""),
  }
}

/** The report's own headline rows, for when no model can phrase them. */
const headline = (rows: readonly { label: string; value: string }[]) => rows.map((x) => `\n- **${x.label}:** ${x.value}`).join("")

async function weeklyReport(db: DbOrTx, m: MisEngine, plan: Plan, viewer?: AssistantViewer): Promise<Retrieval> {
  const ws = m.settings.weekStartDay
  const w = plan.from
    ? resolveWeek(plan.from, m.today, ws)
    : plan.period === "last_week"
      ? { range: previousWeek(m.today, ws) }
      : { range: weekRange(m.today, ws) }
  const rep = weekly(m, w.range)
  const all = await moneyIn(db, m, w.range, formatRangeShort(w.range), viewer)
  return {
    facts: {
      incomeInAll: all.facts,
      week: formatRangeShort(w.range),
      sections: rep.sections.map((sec) => ({
        title: sec.title,
        rows: sec.rows.map((r) => ({
          label: r.label,
          total: r.fmt === "pct" ? formatPct(r.total) : r.total,
          google: r.google,
          meta: r.meta,
          other: r.other,
        })),
      })),
      hrServices: rep.services,
      nonConversion: rep.nonConversion.slice(0, 8),
      dataAsOf: rep.dataAsOf ? formatDate(rep.dataAsOf) : null,
      lastImportDate: rep.lastImportDate ? formatDate(rep.lastImportDate) : null,
      dataMayBeStale: rep.stale || undefined,
    },
    records: [],
    links: [{ label: `Open Weekly MIS (${formatRangeShort(w.range)})`, href: links.weekly(w.range.from) }],
    summary: `Here is the Weekly MIS for ${formatRangeShort(w.range)}.${headline(
      rep.sections.filter((x) => ["candidate", "employer", "hr_service"].includes(x.id)).flatMap((x) => x.rows.slice(0, 1).map((r) => ({ label: `${x.title}, ${r.label}`, value: formatInt(r.total) }))),
    )}\nRecruitment income collected: ${all.facts.recruitmentIncomeCollected}.${all.text}`,
  }
}

async function monthlyReport(db: DbOrTx, m: MisEngine, plan: Plan, viewer?: AssistantViewer): Promise<Retrieval> {
  const month: ISODate = plan.from
    ? monthStart(plan.from)
    : plan.period === "last_month"
      ? previousMonth(m.today).from
      : monthStart(m.today)
  const rep = monthly(m, month)
  const range = monthRange(month)
  const all = await moneyIn(db, m, range, formatMonth(month), viewer)
  const rows = rep.rows.slice(0, 90).map((r) =>
    r.header
      ? { section: r.label }
      : {
          label: r.label,
          current: r.current,
          previous: r.previous,
          changePct: formatPct(r.changePct),
          qtd: r.qtd ?? undefined,
          ytd: r.ytd ?? undefined,
          note: r.note,
        },
  )
  return {
    facts: { month: formatMonth(month), incomeInAll: all.facts, rows, basis: rep.basis },
    records: [],
    links: [{ label: `Open Monthly MIS (${formatMonth(month)})`, href: links.monthly(month) }],
    summary: `Here is the Monthly MIS for ${formatMonth(month)}.${headline(LEAD_TYPES.map((t) => ({ label: `${LEAD_TYPE_LABEL[t]} enquiries`, value: formatInt(m.enquiries(range, { type: t }).length) })))}\nRecruitment income collected: ${all.facts.recruitmentIncomeCollected}.${all.text}`,
  }
}

function sources(m: MisEngine, plan: Plan): Retrieval {
  const period = resolvePeriod(plan, m, "this_month") ?? allTime(m)
  const rows = sourcePerformance(m, period.range).filter((r) => !plan.leadType || r.type === LEAD_TYPE_LABEL[plan.leadType])
  const lp = { preset: period.preset, range: period.range }
  return {
    facts: { period: period.label, rows: rows.map((r) => ({ ...r, conversionRate: formatPct(r.conversionRate) })) },
    records: [],
    links: [
      { label: "Open dashboard", href: links.dashboard(lp) },
      { label: "Reports and exports", href: links.reports() },
    ],
    summary: `Source performance for ${period.label}.${headline(PLATFORMS.map((p) => ({ label: PLATFORM_LABEL[p], value: `${formatInt(m.enquiries(period.range, { platform: p, type: plan.leadType }).length)} enquiries` })))}`,
  }
}

function hrServices(m: MisEngine, plan: Plan): Retrieval {
  const period = resolvePeriod(plan, m, "this_month") ?? allTime(m)
  const r = period.range
  const lp = { preset: period.preset, range: period.range }
  return {
    facts: {
      period: period.label,
      services: hrServicePerformance(m, r).map((x) => ({ ...x, conversionRate: formatPct(x.conversionRate) })),
      bySource: PLATFORMS.map((p) => ({
        source: PLATFORM_LABEL[p],
        enquiries: m.enquiries(r, { type: "hr_service", platform: p }).length,
      })),
      nonConversionReasons: nonConversion(m, r, "hr_service").slice(0, 8),
      followUpsDue: m.followUpsDue(r, { type: "hr_service" }).length,
      followUpsOverdue: m.followUpsOverdueNow({ type: "hr_service" }).length,
    },
    records: [],
    links: [{ label: "Open Other HR services", href: links.leadModule("hr_service", lp) }],
    summary: `HR service performance for ${period.label}.${headline(hrServicePerformance(m, r).map((x) => ({ label: x.service, value: `${formatInt(x.enquiries)} enquiries, ${formatInt(x.converted)} converted` }))) || " No HR service enquiries in this period."}`,
  }
}

async function overview(db: DbOrTx, m: MisEngine, plan: Plan, viewer?: AssistantViewer): Promise<Retrieval> {
  const period = resolvePeriod(plan, m, "this_month") ?? allTime(m)
  const all = await moneyIn(db, m, period.range, period.label, viewer)
  const d = dashboard(m, period.range)
  const lp = { preset: period.preset, range: period.range }
  return {
    facts: {
      period: period.label,
      kpis: Object.fromEntries(Object.entries(d.kpis).map(([k, v]) => [k, { value: v.value, previousPeriod: v.previous }])),
      incomeInAll: all.facts,
      incomeScope: "\"income\" is recruitment income only (Income and targets); incomeInAll has the Business Development payments and the combined total.",
      income: d.money.map((x) => ({
        currency: x.currency,
        collected: formatMoney(x.collected, x.currency),
        target: x.target ? formatMoney(x.target, x.currency) : "no target",
        achievement: formatPct(x.achievement),
      })),
      hasData: d.hasData,
    },
    records: [],
    links: [{ label: "Open dashboard", href: links.dashboard(lp) }],
    summary: `Overview for ${period.label}: ${formatInt(d.kpis.candidateEnquiries.value)} candidate, ${formatInt(d.kpis.employerEnquiries.value)} employer and ${formatInt(d.kpis.hrEnquiries.value)} HR service enquiries. Recruitment income collected: ${all.facts.recruitmentIncomeCollected}.${all.text}`,
  }
}

function help(): Retrieval {
  return {
    facts: {
      capabilities: [
        "Find candidates, employers and HR service enquiries by name or CRM ID",
        "Look up BD quotations, work orders, invoices and payments by number or company",
        "List leads by source, stage and period",
        "Recruitment performance and conversion",
        "Income, collections and targets",
        "Weekly and Monthly MIS summaries",
      ],
    },
    records: [],
    links: [
      { label: "Open Weekly MIS", href: "/dashboard/weekly" },
      { label: "Open dashboard", href: "/dashboard" },
    ],
    summary:
      "I can find candidates, employers and HR service enquiries by name, look up Business Development quotations, work orders, invoices and payments by number or company, and summarise recruitment, income and the Weekly / Monthly MIS.",
  }
}

/** Run the plan. Read-only. */
export async function retrieve(db: DbOrTx, m: MisEngine, plan: Plan, viewer?: AssistantViewer): Promise<Retrieval> {
  switch (plan.intent) {
    case "find":
      return find(db, m, plan)
    case "list":
      return list(m, plan)
    case "pipeline":
      return pipeline(m, plan)
    case "income":
      return income(db, m, plan, viewer)
    case "bd":
      return bdLookup(db, m, plan, viewer)
    case "weekly":
      return weeklyReport(db, m, plan, viewer)
    case "monthly":
      return monthlyReport(db, m, plan, viewer)
    case "sources":
      return sources(m, plan)
    case "hr_services":
      return hrServices(m, plan)
    case "overview":
      return overview(db, m, plan, viewer)
    default:
      return help()
  }
}

/** Stage names per lead type, for the planner prompt. */
export function stageLabels(m: MisEngine): Record<string, string[]> {
  return Object.fromEntries(LEAD_TYPES.map((t) => [t, m.stagesOf(t).map((x) => x.label)]))
}
