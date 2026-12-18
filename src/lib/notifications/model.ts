import { can, type Role } from "@/lib/permissions"

/**
 * In-app notifications: recent events and due work, built on request from the records each role may already read
 * (no notifications table). Read state is kept in the browser. Pure helpers here so they can be tested.
 */
export type NotificationKind =
  | "payment"
  | "quote-won"
  | "quote-lost"
  | "import"
  | "followups-due"
  | "followups-overdue"
  | "invoices-overdue"

export type NotificationItem = {
  /** Stable id: one per record event, or one per day for "due" summaries (e.g. "followups-due:2026-12-14"). */
  id: string
  kind: NotificationKind
  title: string
  body: string
  href: string
  /** ISO timestamp, newest first. */
  at: string
}

/** How far back record events are shown. */
export const NOTIFICATION_DAYS = 7
export const NOTIFICATION_LIMIT = 20

/** Which kinds of notification a role receives. Business Development needs its module on as well (checked by the service). */
export function notificationSources(role: Role) {
  return {
    /** Quotation decisions and follow-up tasks (employees: only their own enquiries). */
    bd: can(role, "bd:view"),
    /** Payments received and overdue invoices: finance roles only. */
    finance: can(role, "bd:finance"),
    /** Saved recruitment / income imports. */
    imports: can(role, "imports:manage") || can(role, "reports:view"),
  }
}

/** Good news gets a celebration; overdue work gets a gentle nudge. */
export const NOTIFICATION_TONE: Record<NotificationKind, "good" | "info" | "warn"> = {
  payment: "good",
  "quote-won": "good",
  import: "good",
  "quote-lost": "info",
  "followups-due": "info",
  "followups-overdue": "warn",
  "invoices-overdue": "warn",
}

/** The animation shown with each kind (public/lottie). */
export const NOTIFICATION_MASCOT = {
  payment: "laughing-cat",
  "quote-won": "laughing-cat",
  import: "loafing-cat",
  "quote-lost": "curious-ghost",
  "followups-due": "coffee-horse",
  "followups-overdue": "curious-ghost",
  "invoices-overdue": "curious-ghost",
} as const satisfies Record<NotificationKind, string>

export const newestFirst = (items: NotificationItem[]) =>
  [...items].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1)).slice(0, NOTIFICATION_LIMIT)

/** Items the user has not opened the bell on yet. */
export const unreadOf = (items: NotificationItem[], seen: ReadonlySet<string>) => items.filter((i) => !seen.has(i.id))

/**
 * Items to pop up: ones never delivered to this browser before. The very first load only records what exists
 * (`known` is null), so a returning user is not flooded; at most `max` pop-ups at once.
 */
export function toAnnounce(items: NotificationItem[], known: ReadonlySet<string> | null, max = 3) {
  if (!known) return []
  return items.filter((i) => !known.has(i.id)).slice(0, max)
}
