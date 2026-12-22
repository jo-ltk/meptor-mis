/** Headline figures of a lead page, and how one archived record changes them (see dashboard/lead-figures.tsx). */
export type LeadFigureNumbers = { total: number; google: number; meta: number; won: number; lost: number; open: number; overdue: number }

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
}

export function adjustFigures(base: LeadFigureNumbers, removed: readonly LeadFact[]): LeadFigureNumbers {
  const count = (has: (f: LeadFact) => boolean) => removed.filter(has).length
  const less = (n: number, has: (f: LeadFact) => boolean) => Math.max(0, n - count(has))
  return {
    total: less(base.total, (f) => f.inPeriod),
    google: less(base.google, (f) => f.inPeriod && f.platform === "google"),
    meta: less(base.meta, (f) => f.inPeriod && f.platform === "meta"),
    won: less(base.won, (f) => f.won),
    lost: less(base.lost, (f) => f.lost),
    open: less(base.open, (f) => f.open),
    overdue: less(base.overdue, (f) => f.overdue),
  }
}
