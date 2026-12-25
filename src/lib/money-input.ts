/** What an amount box accepts and says, the same in every form (client-safe, pure). */

/** Digits, thousands separators and up to 2 decimals. A leading minus is let in so the "above 0" check can refuse it: when it was
 * swallowed, typing -1 quietly became 1. */
export const MONEY_TYPING = /^-?[\d,]*\.?\d{0,2}$/

/** "1,000.50" → 1000.5; NaN for anything that is not an amount. Empty text is 0, as in a number box. */
export const moneyNumber = (v: string) => Number(v.replace(/,/g, ""))

export const MONEY_DECIMALS_MESSAGE = "Enter an amount with up to 2 decimal places."
export const MONEY_DIGITS_MESSAGE = "Enter the amount in numbers only, like 1,000.50."

/** The most any amount can be: 100 crore. More is a typing mistake, and one such row would swamp every total. */
export const MONEY_MAX = 1_000_000_000
/** From here a form asks "is this right?" before saving: 1 crore. */
export const LARGE_MONEY = 10_000_000
/** One month of one ads account: at most 10 crore, asked about from 10 lakh. */
export const AD_SPEND_MAX = 100_000_000
export const LARGE_AD_SPEND = 1_000_000
export const moneyTooLarge = (max = MONEY_MAX) =>
  `That amount is too large. The most is ${max / 10_000_000} crore (${max.toLocaleString("en-IN")}). Check for an extra digit.`

/** Why this text cannot stand in an amount box, or null when it can. Digits and a dot are never called unsupported characters. */
export function moneyTypingProblem(text: string): string | null {
  const t = text.trim()
  if (MONEY_TYPING.test(t)) return null
  return /^-?[\d,]*\.\d{3,}$/.test(t) ? MONEY_DECIMALS_MESSAGE : MONEY_DIGITS_MESSAGE
}

/** A field's own check, asked only once the text is an amount at all: 1.005 is refused as typed and never reaches a save. */
export const withMoneyCheck =
  <A>(validate?: (v: string, all: A) => string | null | undefined) =>
  (v: string, all: A): string | null =>
    moneyTypingProblem(v) ?? (moneyNumber(v) > MONEY_MAX ? moneyTooLarge() : null) ?? validate?.(v, all) ?? null

/** The amount in the box, or why there is none. Never rounds or cuts: what is saved is exactly what was typed. */
export function parseMoney(text: string): { ok: true; amount: number } | { ok: false; error: string } {
  const t = text.trim()
  const error = moneyTypingProblem(t) ?? (/\d/.test(t) ? null : "Enter an amount.")
  return error ? { ok: false, error } : { ok: true, amount: moneyNumber(t) }
}
