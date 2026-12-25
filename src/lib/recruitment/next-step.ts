/** The one thing to do next with a candidate or an employer, shown on their row. Client-safe. */
import { formatDate } from "@/lib/dates"
import { candidateTodo, type VacancyCandidate } from "@/lib/recruitment/vacancy-view"

export type LiveShare = Pick<VacancyCandidate, "interviewStage" | "interviewDate" | "outcome">
export type RowStep = {
  /** follow-up = the follow-up dialog, jobs = the jobs tab, add-vacancy = the vacancy form there, none = finished. */
  kind: "follow-up" | "jobs" | "add-vacancy" | "none"
  text: string
  /** Said under the button, which has room for a few words only. */
  note?: string
  /** Nothing to do today. */
  waiting?: boolean
}
type Row = { stageCategory: string; nextFollowUp: string | null }

/** A follow-up that is due comes first; `rest` decides when nothing is due. */
function stepOf(row: Row, due: boolean, today: string, rest: () => RowStep | null): RowStep {
  if (row.stageCategory === "won" || row.stageCategory === "lost") return { kind: "none", text: "Nothing to do" }
  if (due)
    return row.nextFollowUp === today
      ? { kind: "follow-up", text: "Follow up today" }
      : { kind: "follow-up", text: "Follow up", note: `Was due ${formatDate(row.nextFollowUp)}` }
  return (
    (row.stageCategory === "on_hold" ? null : rest()) ??
    (row.nextFollowUp
      ? { kind: "follow-up", text: `Follow up on ${formatDate(row.nextFollowUp)}`, waiting: true }
      : { kind: "follow-up", text: "Plan a follow-up" })
  )
}

/** `share` = their CV share that needs attention first, when one is in progress. */
export const candidateNext = (row: Row & { share?: LiveShare | null }, due: boolean, today: string) =>
  stepOf(row, due, today, () => {
    const todo = row.share && candidateTodo(row.share, today)
    if (todo) return { kind: "jobs", text: todo.text, waiting: todo.waiting }
    return row.nextFollowUp ? null : { kind: "jobs", text: "Find a job" }
  })

export const employerNext = (row: Row & { openVacancies: number }, due: boolean, today: string, withVacancies = true) =>
  stepOf(row, due, today, () => {
    if (!withVacancies) return null
    if (!row.openVacancies) return { kind: "add-vacancy", text: "Add vacancy" }
    return row.nextFollowUp ? null : { kind: "jobs", text: "Find candidates" }
  })

/** Of several CV shares, the one that needs something soonest. */
export function mostUrgent<T extends LiveShare>(shares: readonly T[], today: string): T | null {
  const rank = (x: T) => candidateTodo(x, today)?.rank ?? 99
  return shares.reduce<T | null>((best, x) => (!best || rank(x) < rank(best) ? x : best), null)
}
