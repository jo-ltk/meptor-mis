/** What the HR Services page can be asked to show, one row of it, and what to do next with an enquiry. Client-safe. */
import { isFinished, leadQuery, type LeadRow, type LeadStage } from "./lead-view"

export const HR_VIEWS = ["all", "due", "active", "converted", "closed"] as const
export type HrView = (typeof HR_VIEWS)[number]
export const HR_VIEW_LABEL: Record<HrView, string> = {
  all: "All",
  due: "Follow-up due",
  active: "Active",
  converted: "Converted",
  closed: "Closed",
}

export type HrServiceRow = LeadRow & { contactPerson: string | null; email: string | null; serviceType: string | null }

export const hrServiceQuery = (get: (name: string) => string | undefined) => leadQuery(HR_VIEWS, ["due"], get)

/** What staff do to reach a stage, by the stage's own key (labels can be renamed in Settings). */
const DOING: Record<string, string> = {
  contacted: "Contact them",
  consultation: "Hold the consultation",
  commercial_discussion: "Discuss the fees",
  proposal_sent: "Send the proposal",
  agreement_signed: "Get the agreement signed",
  follow_up: "Follow up once more",
  converted: "Mark as converted",
}

/** The one thing to do now: the next active stage in the normal order. Null when finished, on hold or at the end. */
export function nextStep(
  row: Pick<LeadRow, "stageId" | "stageCategory">,
  stages: readonly LeadStage[],
): { stage: LeadStage; label: string } | null {
  const rank = stages.find((x) => x.id === row.stageId)?.rank
  if (isFinished(row.stageCategory) || rank == null) return null
  const stage = stages.filter((x) => x.isActive && x.rank !== null && x.rank > rank).sort((a, b) => a.rank! - b.rank!)[0]
  return stage ? { stage, label: DOING[stage.key] ?? `Move to ${stage.label}` } : null
}
