/** What the Candidates page can be asked to show, and one row of it. Client-safe: used by the page and by its controls. */
export const CANDIDATE_VIEWS = ["all", "due", "active", "joined", "closed"] as const
export type CandidateView = (typeof CANDIDATE_VIEWS)[number]
export const CANDIDATE_VIEW_LABEL: Record<CandidateView, string> = {
  all: "All",
  due: "Follow-up due",
  active: "Active",
  joined: "Joined",
  closed: "Closed",
}

export const CANDIDATE_SORTS = ["newest", "followup", "name"] as const
export type CandidateSort = (typeof CANDIDATE_SORTS)[number]
export const CANDIDATE_SORT_LABEL: Record<CandidateSort, string> = {
  newest: "Newest first",
  followup: "Next follow-up first",
  name: "Name A to Z",
}

/** `?owner=` value for candidates nobody is assigned to. */
export const UNASSIGNED = "__none__"

export type CandidateRow = {
  id: string
  externalId: string | null
  name: string
  phone: string | null
  jobRole: string | null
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

export type CandidateStage = { id: number; label: string; category: string; isActive: boolean; count: number }

const oneOf = <T extends string>(list: readonly T[], v: string | undefined, fallback: T): T =>
  (list as readonly string[]).includes(v ?? "") ? (v as T) : fallback

export type CandidateQuery = {
  search: string
  view: CandidateView
  stageId: number | null
  owner: string
  sort: CandidateSort
}

/** Reads the URL. Anything unknown falls back to the plain list. */
export function candidateQuery(get: (name: string) => string | undefined): CandidateQuery {
  const stageId = /^\d{1,9}$/.test(get("stage") ?? "") ? Number(get("stage")) : null
  const view = oneOf(CANDIDATE_VIEWS, get("view"), "all")
  return {
    search: (get("q") ?? "").trim().slice(0, 200),
    // A stage already says active, joined or closed: "Closed" with stage "Interview" could only ever be empty.
    view: stageId && view !== "due" ? "all" : view,
    stageId,
    owner: (get("owner") ?? "").slice(0, 180),
    sort: oneOf(CANDIDATE_SORTS, get("sort"), "newest"),
  }
}
