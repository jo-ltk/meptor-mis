/**
 * Follow-ups completed on this screen, and how they change the tiles, headings and lists before the refreshed page arrives. Pure, like
 * income-live.ts: a completion stops counting as soon as the server no longer sends that follow-up, so nothing is subtracted twice.
 */
import { addDays } from "@/lib/dates"

export type FollowUpKind = "leads" | "bd"
export type FollowUpBucket = "overdue" | "today" | "week"
export type FollowUpCounts = Record<FollowUpBucket, Record<FollowUpKind, number>>
/** `key` names one follow-up (a lead on a date, or a BD task); `next` is the date of the following one, if any. */
export type CompletedFollowUp = { key: string; kind: FollowUpKind; date: string; next: string | null }

export const leadFollowUpKey = (id: string, date: string) => `lead:${id}:${date}`
export const bdFollowUpKey = (taskId: string) => `bd:${taskId}`

/** The figures a follow-up on this date counts in ("week" includes today). */
export function bucketsOf(date: string, today: string, days: number): FollowUpBucket[] {
  if (date < today) return ["overdue"]
  if (date === today) return ["today", "week"]
  return date <= addDays(today, days) ? ["week"] : []
}

/** Completions the server's rows do not show yet. */
export const pendingCompletions = (done: readonly CompletedFollowUp[], serverKeys: readonly string[]) =>
  done.filter((d) => serverKeys.includes(d.key))

export function countsAfter(server: FollowUpCounts, pending: readonly CompletedFollowUp[], today: string, days: number): FollowUpCounts {
  const out: FollowUpCounts = { overdue: { ...server.overdue }, today: { ...server.today }, week: { ...server.week } }
  for (const d of pending) {
    for (const b of bucketsOf(d.date, today, days)) out[b][d.kind] = Math.max(0, out[b][d.kind] - 1)
    if (d.next) for (const b of bucketsOf(d.next, today, days)) out[b][d.kind] += 1
  }
  return out
}
