/**
 * Row normalisation + validation (pure; no database access).
 * Produces a normalised record and a list of human-readable issues per row.
 * Errors block the row; warnings are shown but the row can be imported.
 */
import { addDays, monthStart, parseDate, quarterRange, fiscalYearStart, type DateFormat, type ISODate, formatDate } from "@/lib/dates"
import {
  INCOME_TYPE_LABEL,
  isLeadType,
  normaliseKey,
  PLATFORM_LABEL,
  type DataType,
  type LeadType,
  type LookupList,
  type Platform,
  type StageCategory,
} from "@/lib/domain"
import { FIELDS, NAME_FIELD, type FieldDef } from "./fields"
import { emailProblem, positionsProblem } from "@/lib/entry-rules"
import { incomeRecordSchema, paymentSchema, targetSchema } from "@/lib/entry-validation"
import { phoneFromCell, phoneProblem, phoneShapeProblem } from "@/lib/phone"

/** Same limit as the manual candidate / lead forms. */
const NAME_MAX_LENGTH = 180

export type Severity = "error" | "warning"
export type Issue = { field: string | null; severity: Severity; code: string; message: string; value?: string | null }

export type StageInfo = {
  id: number
  leadType: string
  key: string
  label: string
  rank: number | null
  category: StageCategory
  dateField: string | null
  isActive: boolean
}
export type SourceInfo = { id: number; name: string; platform: Platform }

export type ValidationContext = {
  dataType: DataType
  dateFormat: DateFormat
  defaultCurrency: string | null
  currencies: string[]
  stages: StageInfo[]
  /** key = `${leadType}|${normalisedAlias}` → stage id */
  stageAliases: Map<string, number>
  sources: SourceInfo[]
  /** key = normalised alias → source id */
  sourceAliases: Map<string, number>
  lookups: Record<LookupList, string[]>
  today: ISODate
  fyStartMonth: number
  /** Meta Ads / Google Ads imports: every lead row must come from this platform; rows from any other source are refused. */
  platformScope?: Platform | null
  /** Income imports only: normalised user e-mail → user id (assigned consultants). */
  consultants?: Map<string, string>
  /** Demo data only, see StageParams. */
  allowMadeUpPhones?: boolean
}

/**
 * `defaulted` lists the fields we filled in because the file had nothing usable. They count for a new record only: on an
 * existing record a guess must never replace what staff already entered.
 */
export type NormalisedRow = Record<string, unknown> & { extra: Record<string, unknown>; defaulted?: string[] }

export type RowResult = { normalized: NormalisedRow; issues: Issue[] }

/** The money rules of the entry forms, by import field. */
const MONEY_RULES: Record<string, { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } } }> = {
  amount: incomeRecordSchema.shape.amount,
  paid_amount: paymentSchema.shape.amount,
  target_amount: targetSchema.shape.targetAmount,
}

export function cleanText(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  const s = String(v).replace(/\s+/g, " ").trim()
  return s === "" ? null : s
}

/** Parse "1,23,456.50", "₹ 5000", "AED 1,200", "(300)" → number. */
export function parseNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  if (typeof v === "number") return Number.isFinite(v) ? v : null
  let s = String(v).trim()
  if (!s) return null
  // "5k", "2 lakh" and "1e3" are not 5, 2 and 13: the forms refuse them too.
  if (/\d\s*(?:k|l|lacs?|lakhs?|cr|crores?|m|mn|million|thousand)\b|\de[+-]?\d/i.test(s)) return null
  let neg = false
  if (/^\(.*\)$/.test(s)) {
    neg = true
    s = s.slice(1, -1)
  }
  s = s.replace(/[A-Za-z₹$€£¥\s]/g, "").replace(/,/g, "")
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? (neg ? -n : n) : null
}

export function normalisePhone(v: unknown): string | null {
  const s = cleanText(typeof v === "number" ? String(Math.round(v)) : v)
  if (!s) return null
  const plus = s.trim().startsWith("+")
  const digits = s.replace(/\D/g, "")
  if (!digits) return null
  return (plus ? "+" : "") + digits
}

export function enumValue(v: unknown, options: string[]): string | null {
  const n = normaliseKey(v).replace(/[\s-]+/g, "_")
  if (!n) return null
  const aliases: Record<string, string> = {
    hr_services: "hr_service",
    hr: "hr_service",
    other_hr_services: "hr_service",
    other_hr_service: "hr_service",
    candidates: "candidate",
    employers: "employer",
    partially_paid: "partly_paid",
    part_paid: "partly_paid",
    monthly: "month",
    quarterly: "quarter",
    yearly: "year",
    annual: "year",
    total: "all",
    all_income: "all",
    financial_year: "year",
    candidate_recruitment: "candidate",
    employer_recruitment: "employer",
    pending: "expected", // income that has not come in yet
  }
  const find = (key: string | undefined) => options.find((o) => normaliseKey(o).replace(/[\s-]+/g, "_") === key)
  return find(n) ?? find(aliases[n]) ?? null
}

export function resolveStage(ctx: ValidationContext, leadType: LeadType, raw: string): StageInfo | null {
  const n = normaliseKey(raw)
  const pool = ctx.stages.filter((s) => s.leadType === leadType && s.isActive)
  const direct = pool.find((s) => normaliseKey(s.label) === n || normaliseKey(s.key.replace(/_/g, " ")) === n)
  if (direct) return direct
  const id = ctx.stageAliases.get(`${leadType}|${n}`)
  return id ? (pool.find((s) => s.id === id) ?? null) : null
}

export function resolveSource(ctx: ValidationContext, raw: string): SourceInfo | null {
  const n = normaliseKey(raw)
  const direct = ctx.sources.find((s) => normaliseKey(s.name) === n)
  if (direct) return direct
  const id = ctx.sourceAliases.get(n)
  return id ? (ctx.sources.find((s) => s.id === id) ?? null) : null
}

/** Fallback source for client sheets with no/unknown source: the organisation's "Other". */
export function defaultSource(ctx: ValidationContext): SourceInfo | null {
  return ctx.sources.find((x) => normaliseKey(x.name) === "other") ?? ctx.sources.find((x) => x.platform === "other") ?? null
}

/** Fallback stage for client sheets with no/unknown stage: New Enquiry (else first open stage). */
export function defaultStage(ctx: ValidationContext, leadType: LeadType): StageInfo | null {
  const pool = ctx.stages.filter((x) => x.leadType === leadType && x.isActive)
  return (
    pool.find((x) => x.key === "new_enquiry") ??
    pool.filter((x) => x.category === "open").sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999))[0] ??
    null
  )
}

/** "Recruitment" alone does not say who pays; the fee normally comes from the employer. Shown as a warning, never silently. */
const RECRUITMENT_INCOME = /^(recruitment|recruiting|recruitment (income|fees?|services?))$/
/** Business Development money has its own section and must not be counted here as well. */
const BD_INCOME = /^(bd|business dev(elopment)?)( income)?$/
/** An income date further ahead than this is a mistyped year, not a plan. */
const MAX_INCOME_DAYS_AHEAD = 730

const NO_NUMBER = /^\s*(?:-+|–|—|n\/?a|nil|none|not known|unknown)\s*$/i

function label(f: FieldDef) {
  return f.label
}

/** Normalise and validate one row. `values` = file row keyed by header; `columnMap` = field key → header. */
export function validateRow(ctx: ValidationContext, columnMap: Record<string, string>, values: Record<string, unknown>): RowResult {
  const issues: Issue[] = []
  const out: NormalisedRow = { extra: {} }
  const fields = FIELDS[ctx.dataType]
  const mappedHeaders = new Set(Object.values(columnMap).filter(Boolean))
  const defaulted = new Set<string>()
  const isContact = isLeadType(ctx.dataType) || ctx.dataType === "bd_enquiry"

  for (const [h, v] of Object.entries(values)) {
    if (!mappedHeaders.has(h) && v !== null && v !== undefined && v !== "")
      out.extra[h] = v instanceof Date ? v.toISOString().slice(0, 10) : v
  }

  const raw = (key: string) => {
    const h = columnMap[key]
    return h ? values[h] : undefined
  }
  const add = (field: FieldDef | null, severity: Severity, code: string, message: string, value?: unknown) =>
    issues.push({
      field: field?.key ?? null,
      severity,
      code,
      message,
      value: value === undefined || value === null ? null : String(value).slice(0, 200),
    })

  for (const f of fields) {
    const v = raw(f.key)
    const empty = v === undefined || v === null || (typeof v === "string" && v.trim() === "")
    if (empty) {
      // Currency may come from the batch default.
      if (f.type === "currency" && ctx.defaultCurrency) {
        out[f.key] = ctx.defaultCurrency
        continue
      }
      // Amount rows cannot be stored without a currency (NOT NULL): reject the row instead of failing the whole commit.
      if (f.type === "currency") {
        out[f.key] = null
        add(f, "error", "missing_required", `${label(f)} is missing and no default currency was chosen for the file.`)
        continue
      }
      out[f.key] = null
      if (f.required) add(f, "error", "missing_required", `${label(f)} is missing.`)
      continue
    }
    switch (f.type) {
      case "text": {
        out[f.key] = cleanText(v)?.slice(0, 2000) ?? null
        break
      }
      case "date": {
        const d = parseDate(v, ctx.dateFormat)
        if (!d) {
          if (f.key === "enquiry_date" && isContact) {
            defaulted.add("enquiry_date")
            // Client sheets often put the name in the first column; don't reject the row for it.
            out[f.key] = ctx.today
            add(f, "warning", "invalid_date", `${label(f)} "${cleanText(v)}" is not a valid date. Today's date will be used.`, v)
          } else if (f.required) {
            out[f.key] = null
            add(
              f,
              "error",
              "invalid_date",
              `${label(f)} "${cleanText(v)}" is not a valid date (expected ${ctx.dateFormat === "MDY" ? "MM/DD/YYYY" : ctx.dateFormat === "YMD" ? "YYYY-MM-DD" : "DD/MM/YYYY"}).`,
              v,
            )
          } else {
            out[f.key] = null
            add(f, "warning", "invalid_date", `${label(f)} "${cleanText(v)}" is not a valid date and will be left empty.`, v)
          }
        } else out[f.key] = d
        break
      }
      case "number":
      case "integer": {
        // "-" and "N/A" are how a sheet leaves a cell empty.
        if (NO_NUMBER.test(String(v)) && !f.required) {
          out[f.key] = null
          break
        }
        const n = parseNumber(v)
        // Anything else that is not the number the forms accept (0, 2.5, "five", "many") is for staff to correct, never dropped.
        const positions = f.type === "integer" ? positionsProblem(n === null ? String(v) : String(n)) : null
        const money = n !== null && n >= 0 ? MONEY_RULES[f.key]?.safeParse(Math.round((n + Number.EPSILON) * 100) / 100) : undefined
        if (positions) {
          out[f.key] = null
          add(f, "error", "invalid_number", `${label(f)} "${cleanText(v)}": ${positions}`, v)
        } else if (money?.error) {
          out[f.key] = null
          add(f, "error", "invalid_amount", `${label(f)} "${cleanText(v)}": ${money.error.issues[0].message}`, v)
        } else if (n === null || (f.type === "integer" && !Number.isInteger(n))) {
          out[f.key] = null
          add(f, "error", "invalid_number", `${label(f)} "${cleanText(v)}" is not a valid ${f.type === "integer" ? "whole number" : "number"}. Write it in digits.`, v)
        } else if (n < 0) {
          out[f.key] = null
          add(f, "error", "negative_number", `${label(f)} cannot be negative (${n}).`, v)
        } else out[f.key] = Math.round((n + Number.EPSILON) * 100) / 100 // EPSILON: 1.005 → 1.01, not 1.00
        break
      }
      case "email": {
        const s = cleanText(v)?.toLowerCase() ?? null
        out[f.key] = s
        const problem = s ? emailProblem(s) : null
        if (s && problem && isContact && !s.includes("@")) {
          // "none", "-", a missing @: the person is still worth keeping. What was typed stays in the extra details.
          out[f.key] = null
          out.extra[`${f.label} (as written)`] = s
          add(f, "warning", "invalid_email", `Email "${s}" is not a valid email address and will be left empty.`, s)
        } else if (problem)
          add(f, "error", "invalid_email", `Email "${s}" is not a valid email address. Correct it in the file and import the row again.`, s)
        break
      }
      case "phone": {
        const cell = cleanText(typeof v === "number" ? String(Math.round(v)) : v) ?? ""
        const found = phoneFromCell(cell)
        if (!found) {
          // Words, not a number ("none", "call me maybe"): keep the row, leave the phone empty.
          out[f.key] = null
          add(f, "warning", "invalid_phone", `Phone "${cell}" is not a valid phone number and will be left empty.`, v)
        } else {
          // The number is kept even when the cell has words or a second number, so the candidate is not lost.
          // Only the first number is taken; the warning tells staff to check the cell.
          const p = found.phone
          const problem = (ctx.allowMadeUpPhones ? phoneShapeProblem : phoneProblem)(p)
          out[f.key] = problem ? null : p
          if (problem) add(f, "error", "invalid_phone", `Phone "${cell}": ${problem}`, v)
          else if (!found.clean || found.extra)
            add(f, "warning", "phone_extracted", `Phone "${cell}" has words or more than one number. Only ${p} was taken; check the cell.`, v)
        }
        break
      }
      case "currency": {
        const c =
          cleanText(v)
            ?.toUpperCase()
            .replace(/[^A-Z]/g, "") ?? null
        if (!c || !ctx.currencies.includes(c)) {
          out[f.key] = null
          add(
            f,
            "error",
            "unsupported_currency",
            `Currency "${cleanText(v)}" is not enabled. Allowed: ${ctx.currencies.join(", ")}. An administrator can add currencies in Settings.`,
            v,
          )
        } else out[f.key] = c
        break
      }
      case "enum": {
        const e = enumValue(v, f.options ?? [])
        if (!e && f.key === "income_type" && RECRUITMENT_INCOME.test(normaliseKey(v))) {
          out[f.key] = "employer"
          defaulted.add(f.key)
          add(
            f,
            "warning",
            "assumed_income_type",
            `Income type "${cleanText(v)}" does not say who pays. It will be saved as ${INCOME_TYPE_LABEL.employer}; write "Candidate" if the candidate pays.`,
            v,
          )
        } else if (!e) {
          out[f.key] = null
          const allowed = `is not one of: ${(f.options ?? []).join(", ")}.`
          add(
            f,
            // A target for a period we cannot read must not quietly become a monthly one.
            f.required || f.key === "period_type" ? "error" : "warning",
            "invalid_option",
            f.key === "income_type" && BD_INCOME.test(normaliseKey(v))
              ? `${label(f)} "${cleanText(v)}" ${allowed} Business Development money is recorded under Business Development, not here.`
              : `${label(f)} "${cleanText(v)}" ${allowed}`,
            v,
          )
        } else out[f.key] = e
        break
      }
      case "lookup": {
        const s = cleanText(v)
        const list = ctx.lookups[f.lookup!] ?? []
        const match = list.find((x) => normaliseKey(x) === normaliseKey(s))
        out[f.key] = match ?? s
        if (!match)
          add(
            f,
            "warning",
            "unknown_value",
            `${label(f)} "${s}" is not in the list of known values. It will be saved as entered; an administrator can add it in Settings.`,
            s,
          )
        break
      }
      case "source": {
        const s = cleanText(v)!
        out.source_raw = s
        const src = resolveSource(ctx, s)
        if (!src) {
          const fallback = ctx.platformScope ? null : defaultSource(ctx)
          if (fallback) {
            defaulted.add("source")
            out.source_id = fallback.id
            out.source_name = fallback.name
            out.platform = fallback.platform
            add(f, "warning", "unknown_source", `Lead source "${s}" is not recognised. It will be saved as ${fallback.name}.`, s)
          } else {
            out.source_id = null
            out.platform = null
            add(
              f,
              "error",
              "unknown_source",
              `Lead source "${s}" is not recognised. Map it to a known source (e.g. Google Ads, Meta Ads, Other).`,
              s,
            )
          }
        } else {
          out.source_id = src.id
          out.source_name = src.name
          out.platform = src.platform
          if (ctx.platformScope && src.platform !== ctx.platformScope)
            add(
              f,
              "error",
              "wrong_platform",
              `Lead source "${s}" belongs to ${PLATFORM_LABEL[src.platform]}, but this import is for ${PLATFORM_LABEL[ctx.platformScope]} Ads only. Import it from the matching module.`,
              s,
            )
        }
        break
      }
      case "stage": {
        const s = cleanText(v)!
        out.stage_raw = s
        const lt = ctx.dataType
        if (!isLeadType(lt)) break
        const st = resolveStage(ctx, lt, s)
        if (!st) {
          const fallback = defaultStage(ctx, lt)
          if (fallback) {
            defaulted.add("current_stage")
            out.stage_id = fallback.id
            out.stage_key = fallback.key
            out.stage_label = fallback.label
            out.stage_rank = fallback.rank
            out.stage_category = fallback.category
            add(
              f,
              "warning",
              "unknown_stage",
              `Stage "${s}" is not recognised for ${lt === "hr_service" ? "HR services" : lt + "s"}. It will start at ${fallback.label}.`,
              s,
            )
          } else {
            out.stage_id = null
            add(
              f,
              "error",
              "unknown_stage",
              `Stage "${s}" is not recognised for ${lt === "hr_service" ? "HR services" : lt + "s"}. Map it to one of our stages before importing.`,
              s,
            )
          }
        } else {
          out.stage_id = st.id
          out.stage_key = st.key
          out.stage_label = st.label
          out.stage_rank = st.rank
          out.stage_category = st.category
        }
        break
      }
    }
  }

  // ── cross-field rules
  const dt = ctx.dataType
  if (isLeadType(dt)) {
    out.name = out[NAME_FIELD[dt]] ?? null
    if (typeof out.name === "string" && out.name.length > NAME_MAX_LENGTH)
      add(
        fields.find((f) => f.key === NAME_FIELD[dt]) ?? null,
        "error",
        "name_too_long",
        `Name is ${out.name.length} characters long; the maximum is ${NAME_MAX_LENGTH}. Shorten it in the file and import the row again.`,
        String(out.name).slice(0, 60) + "…",
      )
    // Client sheets often have only name/phone: default the rest instead of rejecting every row.
    if (!out.enquiry_date) {
      defaulted.add("enquiry_date")
      out.enquiry_date = ctx.today
      add(fields.find((f) => f.key === "enquiry_date") ?? null, "warning", "defaulted", "No enquiry date. Today's date will be used.")
    }
    if (!out.source_id && !ctx.platformScope) {
      const fallback = defaultSource(ctx)
      if (fallback) {
        defaulted.add("source")
        out.source_id = fallback.id
        out.source_name = fallback.name
        out.source_raw = out.source_raw ?? fallback.name
        out.platform = fallback.platform
        add(fields.find((f) => f.key === "source") ?? null, "warning", "defaulted", `No lead source. It will be saved as ${fallback.name}.`)
      }
    }
    if (!out.stage_id) {
      const fallback = defaultStage(ctx, dt)
      if (fallback) {
        defaulted.add("current_stage")
        out.stage_id = fallback.id
        out.stage_key = fallback.key
        out.stage_label = fallback.label
        out.stage_rank = fallback.rank
        out.stage_category = fallback.category
        out.stage_raw = out.stage_raw ?? fallback.label
        add(fields.find((f) => f.key === "current_stage") ?? null, "warning", "defaulted", `No current stage. It will start at ${fallback.label}.`)
      }
    }
    const enq = out.enquiry_date as ISODate | null
    if (enq && enq > ctx.today)
      add(fields.find((f) => f.key === "enquiry_date")!, "error", "future_date", `Enquiry date ${formatDate(enq)} is in the future.`, enq)
    if (!out.external_id)
      add(
        null,
        "warning",
        "missing_id",
        "No record ID. This row can be imported, but next week's file cannot be matched to it automatically.",
      )
    if (dt === "candidate" && !out.phone && !out.email) add(null, "warning", "missing_contact", "No phone number or email.")
    if (out.stage_category === "lost" && !out.non_conversion_reason)
      add(null, "warning", "missing_reason", "Lost / not converted, but no non-conversion reason is given.")
    for (const st of ctx.stages.filter((s) => s.leadType === dt && s.dateField)) {
      const d = out[st.dateField!] as ISODate | null
      if (d && enq && d < enq)
        add(
          fields.find((f) => f.key === st.dateField) ?? null,
          "warning",
          "date_before_enquiry",
          `${st.label} date ${formatDate(d)} is before the enquiry date ${formatDate(enq)}.`,
          d,
        )
      if (d && d > addDays(ctx.today, 1))
        add(
          fields.find((f) => f.key === st.dateField) ?? null,
          "warning",
          "future_date",
          `${st.label} date ${formatDate(d)} is in the future; it will not be used as stage history.`,
          d,
        )
    }
  }
  if (dt === "bd_enquiry") {
    out.name = out.company_name ?? null
    if (typeof out.name === "string" && out.name.length > NAME_MAX_LENGTH)
      add(fields[0], "error", "name_too_long", `Company name is ${out.name.length} characters long; the maximum is ${NAME_MAX_LENGTH}.`)
    if (!out.enquiry_date) {
      defaulted.add("enquiry_date")
      out.enquiry_date = ctx.today
      add(fields.find((f) => f.key === "enquiry_date") ?? null, "warning", "defaulted", "No enquiry date. Today's date will be used.")
    }
    if ((out.enquiry_date as ISODate) > ctx.today)
      add(fields.find((f) => f.key === "enquiry_date") ?? null, "error", "future_date", `Enquiry date ${formatDate(out.enquiry_date as ISODate)} is in the future.`)
  }
  if (dt === "income") {
    const amount = out.amount as number | null
    const paid = out.paid_amount as number | null
    const paidDate = out.paid_date as ISODate | null
    // A refused amount (for example a negative one) already has its own message.
    const paidRefused = issues.some((i) => i.field === "paid_amount" && i.severity === "error")
    const incomeDate = out.income_date as ISODate | null
    if (incomeDate && incomeDate > addDays(ctx.today, MAX_INCOME_DAYS_AHEAD))
      add(
        fields.find((f) => f.key === "income_date") ?? null,
        "error",
        "future_date",
        `Income date ${formatDate(incomeDate)} is more than two years ahead. Check the year.`,
        incomeDate,
      )
    if (!paidRefused && (paid !== null) !== (paidDate !== null)) {
      add(null, "error", "incomplete_payment", "Payment amount and payment date must both be filled in (or both left empty).")
    }
    if (paidDate && paidDate > addDays(ctx.today, 1))
      add(
        null,
        "error",
        "future_payment",
        `Payment date ${formatDate(paidDate)} is in the future. Collected income is counted only on actual payment dates.`,
        paidDate,
      )
    if (paid !== null && amount !== null && paid > amount)
      add(null, "warning", "overpaid", `Amount paid (${paid}) is more than the income amount (${amount}).`)
    if ((out.status === "paid" || out.status === "partly_paid") && paid === null && !paidRefused) {
      add(
        null,
        "warning",
        "paid_without_payment",
        "Status says paid, but no payment amount/date is given. Collected income is only counted from payments.",
      )
    }
    if (out.consultant_email && out.income_type && out.income_type !== "hr_service") {
      add(
        fields.find((f) => f.key === "consultant_email") ?? null,
        "error",
        "consultant_not_hr_service",
        "A consultant can only be assigned to HR service income. Clear this cell or change the income type.",
        out.consultant_email,
      )
    } else if (out.consultant_email) {
      const id = ctx.consultants?.get(String(out.consultant_email))
      if (!id)
        add(
          fields.find((f) => f.key === "consultant_email") ?? null,
          "error",
          "unknown_consultant",
          `Consultant "${String(out.consultant_email)}" is not a Meptor MIS user. Use the e-mail address of an existing user, or leave the cell empty.`,
          out.consultant_email,
        )
      else out.consultant_id = id
    }
    if (out.status === "invoiced" && !out.invoice_date)
      add(null, "warning", "missing_invoice_date", "Invoiced, but no invoice date. The income date will be used as the invoice date.")
  }
  if (dt === "targets") {
    const pt = (out.period_type as string | null) ?? "month"
    out.period_type = pt
    const ps = out.period_start as ISODate | null
    if (ps) {
      const fy = ctx.fyStartMonth
      const aligned = pt === "month" ? monthStart(ps) : pt === "quarter" ? quarterRange(ps, fy).from : fiscalYearStart(ps, fy)
      if (aligned !== ps) add(null, "warning", "period_aligned", `Period start ${ps} was moved to the start of its ${pt} (${aligned}).`, ps)
      out.period_start = aligned
    }
  }
  if (defaulted.size) out.defaulted = [...defaulted]
  return { normalized: out, issues }
}

export function hasErrors(issues: Issue[]) {
  return issues.some((i) => i.severity === "error")
}
