/** What the Employers page can be asked to show, one row of it, and its notes and history. Client-safe: used by the page and by its controls. */
import { isISODate } from "@/lib/dates"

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

export const EMPLOYER_SORTS = ["newest", "followup", "name"] as const
export type EmployerSort = (typeof EMPLOYER_SORTS)[number]
export const EMPLOYER_SORT_LABEL: Record<EmployerSort, string> = {
  newest: "Newest first",
  followup: "Next follow-up first",
  name: "Name A to Z",
}

/** `?owner=` value for employers nobody is assigned to. */
export const UNASSIGNED = "__none__"

export type EmployerRow = {
  id: string
  externalId: string | null
  name: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  location: string | null
  industry: string | null
  assignedTo: string | null
  enquiryDate: string
  positionsRequired: number | null
  /** Open vacancies: how many, their positions together, and the newest title. */
  openVacancies: number
  openPositions: number
  topVacancy: string | null
  stageId: number
  stage: string
  stageCategory: string
  nextFollowUp: string | null
  /** Optimistic-locking token (updatedAt). It only ever grows, so the larger of two is the newer copy. */
  version: string
}

export type EmployerStage = { id: number; label: string; category: string; isActive: boolean; count: number }

const oneOf = <T extends string>(list: readonly T[], v: string | undefined, fallback: T): T =>
  (list as readonly string[]).includes(v ?? "") ? (v as T) : fallback

export type EmployerQuery = { search: string; view: EmployerView; stageId: number | null; owner: string; sort: EmployerSort }

/** Reads the URL. Anything unknown falls back to the plain list. */
export function employerQuery(get: (name: string) => string | undefined): EmployerQuery {
  const stageId = /^\d{1,9}$/.test(get("stage") ?? "") ? Number(get("stage")) : null
  const view = oneOf(EMPLOYER_VIEWS, get("view"), "all")
  return {
    search: (get("q") ?? "").trim().slice(0, 200),
    // A stage already says active, placed or closed: "Closed" with stage "Proposal Sent" could only ever be empty.
    view: stageId && view !== "due" && view !== "hiring" ? "all" : view,
    stageId,
    owner: (get("owner") ?? "").slice(0, 180),
    sort: oneOf(EMPLOYER_SORTS, get("sort"), "newest"),
  }
}

/** "Staff Nurse · 3 positions", "Staff Nurse +2 more · 7 positions", "5 positions needed", or null when nothing is recorded. */
export function hiringSummary(r: Pick<EmployerRow, "openVacancies" | "openPositions" | "topVacancy" | "positionsRequired">): string | null {
  const positions = (n: number) => `${n} position${n === 1 ? "" : "s"}`
  if (r.openVacancies > 0)
    return `${r.topVacancy}${r.openVacancies > 1 ? ` +${r.openVacancies - 1} more` : ""} · ${positions(r.openPositions)}`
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

// ───────────────────────────────────────────── Conversations, kept as dated lines in the record's notes

export type Conversation = { date: string; by: string; text: string }
const LINE = /^\[(\d{4}-\d{2}-\d{2}) · ([^\]]+)\] (.+)$/
export const NOTES_MAX = 4000

/** Newest first, one line each; what was already in the notes stays below untouched. */
export function addConversation(notes: string | null, entry: Conversation): string {
  const by = entry.by.replace(/[[\]\s]+/g, " ").trim() || "Staff"
  const line = `[${entry.date} · ${by}] ${entry.text.replace(/\s+/g, " ").trim()}`
  return notes?.trim() ? `${line}\n${notes}` : line
}

/** The dated lines on their own, and everything else that was typed in the notes. */
export function readNotes(notes: string | null): { conversations: Conversation[]; rest: string } {
  const conversations: Conversation[] = []
  const rest: string[] = []
  for (const line of (notes ?? "").split(/\r?\n/)) {
    const m = LINE.exec(line)
    if (m && isISODate(m[1])) conversations.push({ date: m[1], by: m[2], text: m[3] })
    else rest.push(line)
  }
  return { conversations, rest: rest.join("\n").trim() }
}

// ───────────────────────────────────────────── History

export type HistoryItem = { date: string; kind: "conversation" | "stage" | "vacancy" | "cv"; title: string; detail?: string }

/** Everything that happened with an employer in one list, newest first. */
export function employerHistory(input: {
  notes: string | null
  stages: { date: string | null; title: string; detail?: string }[]
  vacancies: { title: string; positions: number; openedDate: string; closedDate: string | null }[]
  submissions: { candidateName: string; vacancyTitle: string | null; sharedDate: string; outcome: string }[]
}): HistoryItem[] {
  const items: HistoryItem[] = [
    ...readNotes(input.notes).conversations.map((c): HistoryItem => ({ date: c.date, kind: "conversation", title: c.text, detail: c.by })),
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
      {
        date: v.openedDate,
        kind: "vacancy",
        title: `Vacancy opened: ${v.title}`,
        detail: `${v.positions} position${v.positions === 1 ? "" : "s"}`,
      },
    ]),
    // Given oldest first; reversed so that two stages of one day still read newest first.
    ...[...input.stages]
      .reverse()
      .flatMap((x): HistoryItem[] => (x.date ? [{ date: x.date, kind: "stage", title: x.title, detail: x.detail }] : [])),
  ]
  return items
    .map((x, i) => ({ x, i }))
    .sort((a, b) => (a.x.date < b.x.date ? 1 : a.x.date > b.x.date ? -1 : a.i - b.i))
    .map(({ x }) => x)
}
