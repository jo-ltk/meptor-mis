/**
 * What the Dashboard, Weekly MIS and Monthly MIS say first: how the money goal is going, and what to do next. Pure rules on figures
 * the reports already have, so the answer is the same every time and never waits for an AI model.
 */
import { daysBetween, type ISODate, type Range } from "@/lib/dates"
import { formatInt, formatPct } from "@/lib/format"
import type { MoneyByCurrency } from "@/lib/reporting/reports"

export type GoalState = "done" | "on-track" | "close" | "behind" | "none"
export type Goal = {
  currency: string
  got: number
  goal: number
  /** Money still needed; 0 once the goal is reached. */
  left: number
  percent: number | null
  /** The share of the goal that should be in by the end of yesterday (0-1); 1 when the period is over. */
  pace: number
  /** Days left to collect, today included; 0 when the period is over. */
  daysLeft: number
  state: GoalState
}

/** Below this share of the expected pace the goal is "behind", above it only "a little behind". */
const CLOSE = 0.75

/** The base currency leads when it has a goal, then any currency with one: goals in different currencies are never added together. */
export function goalOf(
  money: readonly MoneyByCurrency[],
  baseCurrency: string,
  range: Range,
  today: ISODate,
  /** The range ends today only because it runs "to date": there is no last day to race against. */
  toDate = false,
): Goal {
  const m =
    money.find((x) => x.currency === baseCurrency && x.target) ??
    money.find((x) => x.target) ??
    money.find((x) => x.currency === baseCurrency) ??
    money[0]
  const got = m?.collected ?? 0
  const goal = m?.target ?? 0
  const days = daysBetween(range.from, range.to) + 1
  const over = toDate || today > range.to
  const pace = over ? 1 : Math.max(0, daysBetween(range.from, today)) / days
  const state: GoalState =
    goal <= 0 ? "none" : got >= goal ? "done" : !over && got >= goal * pace ? "on-track" : got >= goal * pace * CLOSE ? "close" : "behind"
  return {
    currency: m?.currency ?? baseCurrency,
    got,
    goal,
    left: Math.max(0, Math.round((goal - got) * 100) / 100),
    percent: goal > 0 ? (got / goal) * 100 : null,
    pace,
    daysLeft: over ? 0 : daysBetween(today > range.from ? today : range.from, range.to) + 1,
    state,
  }
}

export const GOAL_WORDS: Record<GoalState, string> = {
  done: "Goal reached",
  "on-track": "On track",
  close: "A little behind",
  behind: "Behind",
  none: "No goal yet",
}

export type NextAction = { id: string; title: string; why: string; href: string; button: string; late?: boolean }

const many = (n: number, one: string, more: string) => `${formatInt(n)} ${n === 1 ? one : more}`

/** Everything waiting for someone, the most urgent first: promised calls, then money, then the data itself. */
export function nextActions(x: {
  overdue: number
  dueToday: number
  /** The list of these calls. */
  callsHref: (show: "overdue" | "today") => string
  lateInvoices: number
  /** Business Development enquiries without a quotation or a planned call. */
  openEnquiries?: number
  /** Business Development invoices not paid yet and not late. */
  unpaidInvoices?: number
  /** Recruitment and HR services money billed and not paid, already written out; null when there is none. */
  unpaid: string | null
  /** The day the data ends, already written out, when it is too old to rely on and this user can upload newer data. */
  oldData: string | null
  /** Share of enquiries whose source is not mapped, when it is high and this user can map it. */
  unmapped?: number | null
}): NextAction[] {
  const list: NextAction[] = []
  if (x.overdue > 0)
    list.push({
      id: "overdue",
      title: `Call ${many(x.overdue, "person", "people")} back`,
      why: "The day we promised to call has passed.",
      href: x.callsHref("overdue"),
      button: "Start calling",
      late: true,
    })
  if (x.dueToday > 0)
    list.push({
      id: "today",
      title: `Call ${many(x.dueToday, "person", "people")} today`,
      why: "These calls are planned for today.",
      href: x.callsHref("today"),
      button: "See today's calls",
    })
  if (x.lateInvoices > 0)
    list.push({
      id: "invoices",
      title: `Ask for ${many(x.lateInvoices, "late payment", "late payments")}`,
      why: "Business Development invoices past their due date.",
      href: "/dashboard/invoices?status=Overdue",
      button: "See late invoices",
      late: true,
    })
  if (x.openEnquiries)
    list.push({
      id: "enquiries",
      title: `Answer ${many(x.openEnquiries, "enquiry", "enquiries")}`,
      why: "Business Development enquiries with no quotation and no call planned.",
      href: "/dashboard/enquiries",
      button: "See enquiries",
    })
  if (x.unpaid)
    list.push({
      id: "unpaid",
      title: `Collect ${x.unpaid}`,
      why: "Recruitment and HR services money billed but not paid.",
      href: "/dashboard/income",
      button: "See who owes",
    })
  if (x.unpaidInvoices)
    list.push({
      id: "invoices-open",
      title: `Watch ${many(x.unpaidInvoices, "unpaid invoice", "unpaid invoices")}`,
      why: "Business Development invoices sent and not late yet.",
      href: "/dashboard/invoices?status=Unpaid",
      button: "See invoices",
    })
  if (x.oldData)
    list.push({
      id: "data",
      title: "Upload a newer Excel file",
      why: `The figures stop at ${x.oldData}.`,
      href: "/dashboard/imports",
      button: "Upload Excel",
    })
  if (x.unmapped)
    list.push({
      id: "sources",
      title: "Name your lead sources",
      why: `${formatPct(x.unmapped)} of enquiries are not marked as Google or Meta.`,
      href: "/dashboard/admin/settings",
      button: "Open lead sources",
    })
  return list
}
