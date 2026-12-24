/** Core domain constants shared by imports, reporting and UI. Client-safe (no server imports). */

export const LEAD_TYPES = ["candidate", "employer", "hr_service"] as const
export type LeadType = (typeof LEAD_TYPES)[number]

export const LEAD_TYPE_LABEL: Record<LeadType, string> = {
  candidate: "Candidate",
  employer: "Employer",
  hr_service: "HR Service",
}

/** What one worksheet can be imported as. `bd_enquiry` is saved as Business Development records and never as recruitment leads. */
export const DATA_TYPES = ["candidate", "employer", "hr_service", "bd_enquiry", "income", "targets"] as const
export type DataType = (typeof DATA_TYPES)[number]

export const DATA_TYPE_LABEL: Record<DataType, string> = {
  candidate: "Candidate Leads",
  employer: "Employer Leads",
  hr_service: "Other HR Services",
  bd_enquiry: "Business Development",
  income: "Income & Payments",
  targets: "Targets",
}

export const DATA_TYPE_DESCRIPTION: Record<DataType, string> = {
  candidate: "Job seekers who enquired with Meptor, with their current recruitment stage.",
  employer: "Companies that asked Meptor to recruit for them.",
  hr_service: "Companies that enquired about other HR services (payroll, compliance, training…).",
  bd_enquiry: "Business Development enquiries: a company and what it asked for.",
  income: "Income records with their status, invoice and payment details.",
  targets: "Income targets per month (or quarter / year), per income type and currency.",
}

export const PLATFORMS = ["google", "meta", "other"] as const
export type Platform = (typeof PLATFORMS)[number]
export const PLATFORM_LABEL: Record<Platform, string> = { google: "Google", meta: "Meta", other: "Other" }

/** Paid-ads platforms of the client MIS: the two values of the shared platform field that count as Paid Ads. */
export const PAID_PLATFORMS = ["google", "meta"] as const satisfies readonly Platform[]
export const PAID_PLATFORM_LABEL: Record<(typeof PAID_PLATFORMS)[number], string> = { google: "Google Ads", meta: "Meta Ads" }

/** Vacancy (one employer requirement) status. Closed vacancies stay for history; matching only suggests open ones. */
export const VACANCY_STATUSES = ["open", "closed"] as const
export type VacancyStatus = (typeof VACANCY_STATUSES)[number]
export const VACANCY_STATUS_LABEL: Record<VacancyStatus, string> = { open: "Open", closed: "Closed" }

/** Where a shared CV has got to with one employer (candidate_submissions.interview_stage). */
export const SUBMISSION_STAGES = ["cv_shared", "screening", "interview_scheduled", "interviewed", "final_round"] as const
export type SubmissionStage = (typeof SUBMISSION_STAGES)[number]
export const SUBMISSION_STAGE_LABEL: Record<SubmissionStage, string> = {
  cv_shared: "CV shared",
  screening: "Screening",
  interview_scheduled: "Interview scheduled",
  interviewed: "Interviewed",
  final_round: "Final round",
}

/** Result of one CV submission (candidate_submissions.outcome). */
export const SUBMISSION_OUTCOMES = ["pending", "shortlisted", "rejected", "selected", "joined", "withdrawn"] as const
export type SubmissionOutcome = (typeof SUBMISSION_OUTCOMES)[number]
export const SUBMISSION_OUTCOME_LABEL: Record<SubmissionOutcome, string> = {
  pending: "Pending",
  shortlisted: "Shortlisted",
  rejected: "Rejected",
  selected: "Selected",
  joined: "Joined",
  withdrawn: "Withdrawn",
}

/** Structured HR-service status vocabularies (forms, imports and reports share these). */
export const HR_CONSULTATION_STATUSES = ["Not started", "Scheduled", "Completed", "Not required"] as const
export const HR_PROPOSAL_AGREEMENT_STATUSES = ["Not started", "Proposal sent", "Agreement pending", "Agreement signed", "Declined"] as const
export const HR_FOLLOW_UP_STATUSES = ["Not required", "Pending", "In progress", "Completed"] as const
export const HR_CONVERSION_STATUSES = ["Pending", "Converted", "Not Converted"] as const

export const STAGE_CATEGORIES = ["open", "won", "lost", "on_hold"] as const
export type StageCategory = (typeof STAGE_CATEGORIES)[number]
/**
 * Stage categories whose leads still need following up: never won or lost; On Hold only when the organisation's setting includes it.
 * The one rule behind the reporting engine (Follow-ups page, reports) and the sidebar badge.
 */
export const followableCategories = (includesOnHold: boolean): StageCategory[] => (includesOnHold ? ["open", "on_hold"] : ["open"])
export const STAGE_CATEGORY_LABEL: Record<StageCategory, string> = {
  open: "In progress",
  won: "Won / final stage",
  lost: "Lost / not converted",
  on_hold: "On hold",
}

export const INCOME_TYPES = ["candidate", "employer", "hr_service"] as const
export type IncomeType = (typeof INCOME_TYPES)[number]
export const INCOME_TYPE_LABEL: Record<IncomeType | "all", string> = {
  candidate: "Candidate recruitment",
  employer: "Employer recruitment",
  hr_service: "Other HR services",
  all: "All income",
}

export const INCOME_STATUSES = ["proposed", "expected", "invoiced", "partly_paid", "paid", "cancelled"] as const
export type IncomeStatus = (typeof INCOME_STATUSES)[number]
export const INCOME_STATUS_LABEL: Record<IncomeStatus, string> = {
  proposed: "Proposed",
  expected: "Expected",
  invoiced: "Invoiced",
  partly_paid: "Partly paid",
  paid: "Paid",
  cancelled: "Cancelled",
}

export const TARGET_PERIOD_TYPES = ["month", "quarter", "year"] as const
export const TARGET_PERIOD_LABEL: Record<string, string> = { month: "Month", quarter: "Quarter", year: "Financial year" }
export type TargetPeriodType = (typeof TARGET_PERIOD_TYPES)[number]

export const EVENT_SOURCES = ["confirmed", "observed", "baseline", "inferred"] as const
export type EventSource = (typeof EVENT_SOURCES)[number]
export const EVENT_SOURCE_LABEL: Record<EventSource, string> = {
  confirmed: "Confirmed history",
  observed: "Observed between imports",
  baseline: "Baseline snapshot",
  inferred: "Passed through (inferred, not recorded)",
}

export const LOOKUP_LISTS = ["hr_service_type", "non_conversion_reason", "payment_model"] as const
export type LookupList = (typeof LOOKUP_LISTS)[number]
export const LOOKUP_LIST_LABEL: Record<LookupList, string> = {
  hr_service_type: "HR service categories",
  non_conversion_reason: "Non-conversion reasons",
  payment_model: "Employer payment models",
}

/** Normalise free text for alias matching: lower-case, trimmed, single spaces, no surrounding punctuation. */
export function normaliseKey(v: unknown): string {
  return String(v ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .replace(/^[\s\-–.:;,]+|[\s\-–.:;,]+$/g, "")
    .trim()
}

export function isLeadType(v: string): v is LeadType {
  return (LEAD_TYPES as readonly string[]).includes(v)
}
export function isDataType(v: string): v is DataType {
  return (DATA_TYPES as readonly string[]).includes(v)
}
