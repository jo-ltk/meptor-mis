/** Headline figures of a lead page, and how one archived record changes them (see dashboard/lead-figures.tsx). */
/** Where every record stands now, whatever its enquiry date. */
export type LeadStanding = { open: number; on_hold: number; won: number; lost: number }
export type LeadFigureNumbers = { standing?: LeadStanding; total: number; google: number; meta: number; won: number; lost: number; open: number; overdue: number }

/** What one listed record contributes to each figure. */
export type LeadFact = {
  id: string
  /** Counted in the list and its "Showing …" total. */
  listed: boolean
  inPeriod: boolean
  platform: string
  won: boolean
  lost: boolean
  open: boolean
  overdue: boolean
  /** Category of its current stage. Only read when the figures carry `standing`. */
  category?: string | null
  /** Not in the headline figures, only in the charts and breakdowns: a move between two open stages or two sources of one platform. */
  charted?: LeadCharted
}
export type LeadCharted = {
  enquiryDate: string
  stage: string | null
  source: string | null
  /** Positions (employers), service (HR services). */
  extra1?: string | number | null
  /** Conversion status (HR services). */
  extra2?: string | null
}

/** An edit just saved: only the values the figures are made of. `category` null = the stage was not found in the form. */
export type LeadEdit = {
  enquiryDate: string
  platform: string | null
  category: string | null
  /** The stage was changed, and on this date. */
  stageChangedOn: string | null
  followUp: string | null
  /** Changed values that only the charts and breakdowns show. */
  charted?: Partial<LeadCharted>
}
export type LeadFigureBasis = { from: string; to: string; today: string; /** Ads pages count one platform only. */ platform: string | null }

/** What the record adds after that edit, by the reporting engine's own rules (enquiries, reached, entered, openLeads, followUpsOverdueNow). */
export function factAfterEdit(before: LeadFact, e: LeadEdit, b: LeadFigureBasis): LeadFact {
  const platform = e.platform ?? before.platform
  if (before.charted) before = { ...before, charted: { ...before.charted, enquiryDate: e.enquiryDate, ...e.charted } }
  if (b.platform && platform !== b.platform)
    return { ...before, platform, inPeriod: false, won: false, lost: false, open: false, overdue: false, ...(before.category !== undefined && { category: null }) }
  const within = (d: string) => d >= b.from && d <= b.to
  const moved = e.stageChangedOn !== null && within(e.stageChangedOn)
  const closed = e.category === "won" || e.category === "lost"
  return {
    ...before,
    platform,
    inPeriod: within(e.enquiryDate),
    // A stage once reached stays reached in the history.
    won: before.won || (moved && e.category === "won"),
    lost: before.lost || (moved && e.category === "lost"),
    open: e.category === null ? before.open : e.category === "open",
    ...(before.category !== undefined && { category: e.category ?? before.category }),
    overdue: !closed && !!e.followUp && e.followUp < b.today && (e.category !== "on_hold" || before.overdue),
  }
}

const COUNTED = ["inPeriod", "platform", "won", "lost", "open", "overdue", "category"] as const
const CHARTED = ["enquiryDate", "stage", "source", "extra1", "extra2"] as const
const sameFact = (a: LeadFact, b: LeadFact) =>
  COUNTED.every((k) => a[k] === b[k]) && CHARTED.every((k) => (a.charted?.[k] ?? null) === (b.charted?.[k] ?? null))

/** Edits the server's own facts do not show yet: once a record's fact differs from the one the edit started from, the server has answered. */
export const pendingEdits = (edits: readonly { before: LeadFact; after: LeadFact }[], facts: readonly LeadFact[]) =>
  edits.filter((e) => {
    const now = facts.find((f) => f.id === e.before.id)
    return !!now && sameFact(now, e.before) && !sameFact(e.before, e.after)
  })

const STANDINGS = ["open", "on_hold", "won", "lost"] as const
/** The standing with these records added (1) or taken out (-1); nothing when the figures carry none. */
const standingWith = (s: LeadStanding | undefined, facts: readonly LeadFact[], sign: 1 | -1) =>
  s && {
    standing: Object.fromEntries(
      STANDINGS.map((k) => [k, Math.max(0, s[k] + sign * facts.filter((f) => f.category === k).length)]),
    ) as LeadStanding,
  }

export function applyLeadEdits(base: LeadFigureNumbers, edits: readonly { before: LeadFact; after: LeadFact }[]): LeadFigureNumbers {
  const add = (n: LeadFigureNumbers, f: LeadFact): LeadFigureNumbers => ({
    ...standingWith(n.standing, [f], 1),
    total: n.total + (f.inPeriod ? 1 : 0),
    google: n.google + (f.inPeriod && f.platform === "google" ? 1 : 0),
    meta: n.meta + (f.inPeriod && f.platform === "meta" ? 1 : 0),
    won: n.won + (f.won ? 1 : 0),
    lost: n.lost + (f.lost ? 1 : 0),
    open: n.open + (f.open ? 1 : 0),
    overdue: n.overdue + (f.overdue ? 1 : 0),
  })
  return edits.reduce((n, e) => add(adjustFigures(n, [e.before]), e.after), base)
}

export function adjustFigures(base: LeadFigureNumbers, removed: readonly LeadFact[]): LeadFigureNumbers {
  const count = (has: (f: LeadFact) => boolean) => removed.filter(has).length
  const less = (n: number, has: (f: LeadFact) => boolean) => Math.max(0, n - count(has))
  return {
    ...standingWith(base.standing, removed, -1),
    total: less(base.total, (f) => f.inPeriod),
    google: less(base.google, (f) => f.inPeriod && f.platform === "google"),
    meta: less(base.meta, (f) => f.inPeriod && f.platform === "meta"),
    won: less(base.won, (f) => f.won),
    lost: less(base.lost, (f) => f.lost),
    open: less(base.open, (f) => f.open),
    overdue: less(base.overdue, (f) => f.overdue),
  }
}
