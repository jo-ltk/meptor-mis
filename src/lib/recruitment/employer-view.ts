/** What the Employers page can be asked to show, one row of it, and its history. Client-safe. */
import { leadHistory, leadQuery, type HistoryItem, type LeadRow } from "./lead-view"

export { addConversation, readNotes, UNASSIGNED } from "./lead-view"

export const EMPLOYER_VIEWS = ["all", "due", "hiring", "active", "placed", "closed"] as const
export type EmployerView = (typeof EMPLOYER_VIEWS)[number]
export const EMPLOYER_VIEW_LABEL: Record<EmployerView, string> = {
  all: "All",
  due: "Follow-up due",
  hiring: "Hiring now",
  active: "Active",
  placed: "Placed",
  closed: "Closed",
}

export type EmployerRow = LeadRow & {
  contactPerson: string | null
  email: string | null
  industry: string | null
  /** As typed on the record. It counts only while the employer has no vacancy (positionsNeeded). */
  positionsRequired: number | null
  /** Positions of all their vacancies together, open and closed; null without any. */
  vacancyPositions: number | null
  /** Open vacancies: how many, their positions together, and the newest title. */
  openVacancies: number
  openPositions: number
  topVacancy: string | null
}

export const employerQuery = (get: (name: string) => string | undefined) => leadQuery(EMPLOYER_VIEWS, ["due", "hiring"], get)

/** How many people an employer needs in total: one answer for the list, the record and the reports (reporting/load.ts). */
export const positionsNeeded = (r: Pick<EmployerRow, "positionsRequired" | "vacancyPositions">) => r.vacancyPositions ?? r.positionsRequired

/** Said where the number on the record is typed, when their vacancies add up to something else. */
export const positionsDiffer = (typed: string, vacancyPositions: number | null | undefined) =>
  vacancyPositions != null && typed.trim() && Number(typed) !== vacancyPositions
    ? `Their vacancies add up to ${positions(vacancyPositions)}. That number is shown and counted, not ${typed.trim()}. Change it under Vacancies.`
    : null

const positions = (n: number) => `${n} position${n === 1 ? "" : "s"}`

/** "Staff Nurse · 3 positions", "Staff Nurse +2 more · 7 positions", "5 positions needed", or null when nothing is recorded. */
export function hiringSummary(r: Pick<EmployerRow, "openVacancies" | "openPositions" | "topVacancy" | "positionsRequired" | "vacancyPositions">): string | null {
  if (r.openVacancies > 0)
    return `${r.topVacancy}${r.openVacancies > 1 ? ` +${r.openVacancies - 1} more` : ""} · ${positions(r.openPositions)}`
  // Only closed vacancies: nobody is needed now.
  if (r.vacancyPositions !== null) return null
  return r.positionsRequired ? `${positions(r.positionsRequired)} needed` : null
}

/**
 * Industry has no column of its own: it is kept with the record's extra columns, where an imported "Industry" column already
 * lands, so typed and imported values are the same thing.
 */
export const INDUSTRY_KEY = "Industry"
const industryKey = (extra: Record<string, unknown>) => Object.keys(extra).find((k) => k.trim().toLowerCase() === "industry")

export function industryOf(extra: Record<string, unknown> | null | undefined): string | null {
  const key = extra ? industryKey(extra) : undefined
  const value = key ? String(extra![key] ?? "").trim() : ""
  return value || null
}

export function withIndustry(extra: Record<string, unknown>, industry: string): Record<string, unknown> {
  const key = industryKey(extra) ?? INDUSTRY_KEY
  const rest = Object.fromEntries(Object.entries(extra).filter(([k]) => k !== key))
  return industry.trim() ? { ...rest, [key]: industry.trim() } : rest
}

/** Everything that happened with an employer in one list, newest first: also its vacancies and the CVs shared with it. */
export function employerHistory(input: {
  notes: string | null
  stages: { date: string | null; title: string; detail?: string }[]
  vacancies: { title: string; positions: number; openedDate: string; closedDate: string | null }[]
  submissions: { candidateName: string; vacancyTitle: string | null; sharedDate: string; outcome: string }[]
}): HistoryItem[] {
  return leadHistory({
    notes: input.notes,
    stages: input.stages,
    more: [
      ...input.submissions.map(
        (x): HistoryItem => ({
          date: x.sharedDate,
          kind: "cv",
          title: `CV shared: ${x.candidateName}`,
          detail: [x.vacancyTitle, x.outcome].filter(Boolean).join(" · "),
        }),
      ),
      ...input.vacancies.flatMap((v): HistoryItem[] => [
        ...(v.closedDate ? [{ date: v.closedDate, kind: "vacancy" as const, title: `Vacancy closed: ${v.title}` }] : []),
        { date: v.openedDate, kind: "vacancy", title: `Vacancy opened: ${v.title}`, detail: positions(v.positions) },
      ]),
    ],
  })
}
