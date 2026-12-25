import type { Edition } from "@/lib/licence/model"

/**
 * The plans on sale. This is the ONE place to change a name, price, length or staff limit; the server always charges what is written here.
 * Someone who already paid keeps what they bought until it ends.
 */
export type Plan = {
  /** Never reuse a code for a different plan: it is stored with every payment. */
  code: string
  name: string
  /** Rupees for the whole period. */
  priceInr: number
  months: number
  /** null: as many as the edition allows (Enterprise: no limit). */
  maxUsers: number | null
  /** Which modules are included: EDITION_DEFINITIONS in src/lib/licence/model.ts. */
  edition: Edition
}

// TODO price confirm: these are placeholder prices, not Meptor's real ones.
export const PLANS: readonly Plan[] = [
  { code: "starter-monthly", name: "Starter", priceInr: 999, months: 1, maxUsers: 5, edition: "starter" },
  { code: "professional-monthly", name: "Professional", priceInr: 2499, months: 1, maxUsers: 25, edition: "professional" },
  { code: "professional-yearly", name: "Professional yearly", priceInr: 24990, months: 12, maxUsers: 25, edition: "professional" },
]

/** Days a workspace keeps working after its plan ends, so that a failed or late payment does not stop the team at once. */
export const PLAN_GRACE_DAYS = 3
/** From this many days before the end, the app asks for the next payment. */
export const PLAN_REMIND_DAYS = 7

/** The date a plan is paid until, once it is time to ask for the next payment. The licence itself ends later, by the grace days. */
export function planEndsSoon(licenceEnds: Date, now = new Date()): Date | null {
  const paidUntil = new Date(licenceEnds.getTime() - PLAN_GRACE_DAYS * 86_400_000)
  return paidUntil.getTime() - now.getTime() <= PLAN_REMIND_DAYS * 86_400_000 ? paidUntil : null
}

export const planByCode = (code: string) => PLANS.find((p) => p.code === code)
export const planLength = (months: number) => (months === 1 ? "1 month" : months === 12 ? "1 year" : `${months} months`)
