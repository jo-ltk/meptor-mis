/** What the Candidates, Employers and HR Services lists have in common. Client-safe: used by the pages and by their controls. */
import { isISODate } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"

export const LEAD_WORDS: Record<LeadType, { one: string; many: string; path: string; add: string }> = {
  candidate: { one: "candidate", many: "candidates", path: "/dashboard/candidates", add: "/dashboard/candidates/new" },
  employer: { one: "employer", many: "employers", path: "/dashboard/employers", add: "/dashboard/leads/new?type=employer" },
  hr_service: { one: "enquiry", many: "enquiries", path: "/dashboard/hr-services", add: "/dashboard/leads/new?type=hr_service" },
}

/** Where a new record is added; from an Ads page the source is then already filled in. */
export function addLeadPath(type: LeadType, platform?: string) {
  const { add } = LEAD_WORDS[type]
  return platform ? `${add}${add.includes("?") ? "&" : "?"}platform=${platform}` : add
}

export const LEAD_SORTS = ["newest", "followup", "name"] as const
export type LeadSort = (typeof LEAD_SORTS)[number]
export const LEAD_SORT_LABEL: Record<LeadSort, string> = {
  newest: "Newest first",
  followup: "Next follow-up first",
  name: "Name A to Z",
}

/** `?owner=` value for records nobody is assigned to. */
export const UNASSIGNED = "__none__"

export type LeadRow = {
  id: string
  externalId: string | null
  name: string
  phone: string | null
  location: string | null
  assignedTo: string | null
  enquiryDate: string
  stageId: number
  stage: string
  stageCategory: string
  nextFollowUp: string | null
  /** Optimistic-locking token (updatedAt). It only ever grows, so the larger of two is the newer copy. */
  version: string
}

export type LeadStage = {
  id: number
  key: string
  label: string
  category: string
  /** Place in the normal order; null for side stages such as On Hold and Lost. */
  rank: number | null
  isActive: boolean
  count: number
}

export type LeadQuery<V extends string = string> = { search: string; view: V; stageId: number | null; owner: string; sort: LeadSort }

const oneOf = <T extends string>(list: readonly T[], v: string | undefined, fallback: T): T =>
  (list as readonly string[]).includes(v ?? "") ? (v as T) : fallback

/**
 * Reads the URL. Anything unknown falls back to the plain list. A stage already says active or closed, so together with a
 * stage only the views in `alongStage` make sense: "Closed" with stage "Interview" could only ever be empty.
 */
export function leadQuery<V extends string>(
  views: readonly V[],
  alongStage: readonly V[],
  get: (name: string) => string | undefined,
): LeadQuery<V> {
  const stageId = /^\d{1,9}$/.test(get("stage") ?? "") ? Number(get("stage")) : null
  const view = oneOf(views, get("view"), views[0])
  return {
    search: (get("q") ?? "").trim().slice(0, 200),
    view: stageId && !alongStage.includes(view) ? views[0] : view,
    stageId,
    owner: (get("owner") ?? "").slice(0, 180),
    sort: oneOf(LEAD_SORTS, get("sort"), "newest"),
  }
}

export const isFinished = (category: string | undefined) => category === "won" || category === "lost"

/** Shown in the confirmation popup (confirm-dialog.tsx). */
export type Question = { title: string; description: string; confirmLabel: string }
type StageStep = Pick<LeadStage, "id" | "label" | "category" | "rank">

/**
 * What to ask before a stage save that changes the reports or ends the record: into any won or lost stage (Joined, Rejected, Lost, Not
 * Interested…), and a candidate out of Joined again. Null = nothing to ask. The forms ask it, and the server refuses such a change that
 * was not confirmed.
 */
export function stageQuestion(type: LeadType, name: string, from: StageStep, to: StageStep): Question | null {
  if (from.id === to.id) return null
  const confirmLabel = `Move to ${to.label}`
  if (type === "candidate" && from.category === "won")
    return {
      title: `Move ${name} out of ${from.label}?`,
      description: `They are at “${from.label}” now and will go to “${to.label}”. They no longer count as ${from.label.toLowerCase()} in the reports. The history stays.`,
      confirmLabel,
    }
  if (!isFinished(to.category)) return null
  return {
    title: `Move ${name} to ${to.label}?`,
    description: "This counts in the reports, and a planned follow-up is removed.",
    confirmLabel,
  }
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

/** Everything that happened with a record in one list, newest first. `more` = what only this type has (vacancies, shared CVs). */
export function leadHistory(input: {
  notes: string | null
  stages: { date: string | null; title: string; detail?: string }[]
  more?: HistoryItem[]
}): HistoryItem[] {
  const items: HistoryItem[] = [
    ...readNotes(input.notes).conversations.map((c): HistoryItem => ({ date: c.date, kind: "conversation", title: c.text, detail: c.by })),
    ...(input.more ?? []),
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

/** The counts of the views once `gone` have left the list, for the moment between an archive and the page's own new counts. */
export function countsWithout<R extends { stageCategory: string }>(
  counts: Record<string, number>,
  categories: Partial<Record<string, readonly string[]>>,
  gone: readonly R[],
  isDue: (row: R) => boolean,
): Record<string, number> {
  const left = (view: string) => (row: R) => view === "all" || (view === "due" ? isDue(row) : !!categories[view]?.includes(row.stageCategory))
  return Object.fromEntries(Object.entries(counts).map(([view, n]) => [view, Math.max(0, n - gone.filter(left(view)).length)]))
}
