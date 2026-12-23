/**
 * Milestone dates a user can enter by hand on a lead (client-safe, pure).
 *
 * Each key is the `dateField` of a pipeline stage (see DEFAULT_STAGES): entering the date a stage was reached stores a
 * confirmed stage event, exactly like an import that carries that date column. Dates are never guessed and a blank field
 * never clears or overwrites a date that is already recorded.
 */
import { isISODate, type ISODate, formatDate } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"

export type LeadDateField = { key: string; label: string }

export const LEAD_DATE_FIELDS: Record<LeadType, LeadDateField[]> = {
  candidate: [
    { key: "cv_shared_date", label: "CV shared" },
    { key: "interview_date", label: "Interview" },
    { key: "selection_date", label: "Selection" },
    { key: "joining_date", label: "Joining" },
  ],
  employer: [
    { key: "proposal_date", label: "Proposal sent" },
    { key: "agreement_date", label: "Agreement signed" },
    { key: "joining_date", label: "Joining confirmed" },
  ],
  hr_service: [
    { key: "consultation_date", label: "Consultation" },
    { key: "commercial_discussion_date", label: "Commercial discussion" },
    { key: "proposal_date", label: "Proposal sent" },
    { key: "agreement_date", label: "Agreement signed" },
  ],
}

/**
 * The furthest stage a set of milestone dates proves was reached. Entering a joining date while the
 * stage still says Selected wrote a Joined history row for a candidate who had not joined on screen;
 * the stage must move with the date (callers advance to this stage when it is ahead of the chosen one).
 */
export function highestMilestoneStage<T extends { dateField: string | null; rank: number | null }>(
  stages: readonly T[],
  dates: Record<string, string>,
): T | null {
  let best: T | null = null
  for (const stage of stages) {
    if (!stage.dateField || !dates[stage.dateField] || stage.rank === null) continue
    if (!best || stage.rank > (best.rank ?? -1)) best = stage
  }
  return best
}

/** Form input name of a milestone date. */
export const dateInputName = (key: string) => `date_${key}`

/** The non-empty milestone dates of a form (`get` reads one form value). Values are returned as typed; check them with `checkLeadDates`. */
export function readLeadDates(type: LeadType, get: (name: string) => string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of LEAD_DATE_FIELDS[type]) {
    const v = get(dateInputName(f.key)).trim()
    if (v) out[f.key] = v
  }
  return out
}

/** The first date problem with the form field it belongs to, so entry forms can mark that field inline. */
export function checkLeadDatesDetailed(
  type: LeadType,
  dates: Record<string, string>,
  enquiryDate: ISODate,
  today: ISODate,
): { message: string; field: string } | null {
  for (const f of LEAD_DATE_FIELDS[type]) {
    const value = dates[f.key]
    if (!value) continue
    const label = `${f.label} date`
    if (!isISODate(value)) return { message: `${label} is not a valid date.`, field: dateInputName(f.key) }
    if (value < enquiryDate)
      return { message: `${label} (${formatDate(value)}) cannot be before the enquiry date (${formatDate(enquiryDate)}).`, field: dateInputName(f.key) }
    if (value > today) return { message: `${label} (${formatDate(value)}) cannot be in the future.`, field: dateInputName(f.key) }
  }
  return null
}

/** A human message for the first problem, or null. Dates must be real, not before the enquiry and not in the future. */
export function checkLeadDates(
  type: LeadType,
  dates: Record<string, string>,
  enquiryDate: ISODate,
  today: ISODate,
  extra: { label: string; value: string }[] = [],
): string | null {
  const all = [
    ...LEAD_DATE_FIELDS[type].filter((f) => dates[f.key]).map((f) => ({ label: `${f.label} date`, value: dates[f.key] })),
    ...extra.filter((e) => e.value),
  ]
  for (const { label, value } of all) {
    if (!isISODate(value)) return `${label} is not a valid date.`
    if (value < enquiryDate) return `${label} (${formatDate(value)}) cannot be before the enquiry date (${formatDate(enquiryDate)}).`
    if (value > today) return `${label} (${formatDate(value)}) cannot be in the future.`
  }
  return null
}
