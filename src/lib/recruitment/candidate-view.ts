/** What the Candidates page can be asked to show, and one row of it. Client-safe. */
import { leadQuery, type LeadRow } from "./lead-view"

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

export type CandidateRow = LeadRow & { jobRole: string | null }

export const candidateQuery = (get: (name: string) => string | undefined) => leadQuery(CANDIDATE_VIEWS, ["due"], get)
