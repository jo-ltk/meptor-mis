/** What the Candidates page can be asked to show, and one row of it. Client-safe. */
import { leadQuery, type LeadRow } from "./lead-view"
import type { LiveShare } from "./next-step"

export { UNASSIGNED } from "./lead-view"

export const CANDIDATE_VIEWS = ["all", "due", "active", "joined", "closed"] as const
export type CandidateView = (typeof CANDIDATE_VIEWS)[number]
export const CANDIDATE_VIEW_LABEL: Record<CandidateView, string> = {
  all: "All",
  due: "Follow-up due",
  active: "Active",
  joined: "Joined",
  closed: "Closed",
}

/** `share` = of their CVs that are with an employer, the one that needs something soonest. */
export type CandidateRow = LeadRow & { jobRole: string | null; email: string | null; share?: LiveShare | null }

export const candidateQuery = (get: (name: string) => string | undefined) => leadQuery(CANDIDATE_VIEWS, ["due"], get)
