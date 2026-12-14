/**
 * One definition of "the same phone number / e-mail" for manual entry, editing and Excel import.
 *
 * Phone key: digits only, compared on the last 10 digits, so "+44 7700 900123", "07700 900123" and "7700900123"
 * all match (country code and trunk prefix ignored). Numbers with fewer than 7 digits are never matched.
 */
import { sql, type SQL, type AnyColumn } from "drizzle-orm"

export const PHONE_MIN_DIGITS = 7
export const PHONE_MAX_DIGITS = 15 // E.164
const PHONE_KEY_DIGITS = 10

/** The comparable key for a phone number, or null when it is too short to match on. */
export function phoneKey(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "")
  return digits.length >= PHONE_MIN_DIGITS ? digits.slice(-PHONE_KEY_DIGITS) : null
}

export function emailKey(raw: unknown): string | null {
  const e = String(raw ?? "").trim().toLowerCase()
  return e || null
}

/**
 * Validation for a typed phone number: only digits, spaces, "+", "-", ".", "/" and brackets, with 7–15 digits.
 * Returns an error message, or null when the value is empty or valid.
 */
export function phoneProblem(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  const digits = v.replace(/\D/g, "").length
  if (!/^\+?[0-9\s().\-/]+$/.test(v) || digits < PHONE_MIN_DIGITS || digits > PHONE_MAX_DIGITS)
    return `Enter a valid phone number (${PHONE_MIN_DIGITS}–${PHONE_MAX_DIGITS} digits; only digits, spaces, +, -, brackets).`
  return null
}

/** SQL expression matching a phone column against phoneKey(). */
export function phoneKeySql(column: AnyColumn): SQL {
  return sql`right(regexp_replace(coalesce(${column}, ''), '[^0-9]', '', 'g'), ${PHONE_KEY_DIGITS})`
}

/** SQL expression matching an e-mail column against emailKey(). */
export function emailKeySql(column: AnyColumn): SQL {
  return sql`lower(trim(coalesce(${column}, '')))`
}

/**
 * Serialises duplicate checks for the same contact details until the surrounding transaction ends, so two
 * simultaneous submissions of the same candidate cannot both pass the "does it already exist?" check.
 * Locks are taken in sorted order (no deadlock between a phone-first and an e-mail-first request).
 */
export function contactLockKeys(leadType: string, phone: string | null, email: string | null): string[] {
  return [phone ? `lead:${leadType}:p:${phone}` : null, email ? `lead:${leadType}:e:${email}` : null].filter((k): k is string => !!k).sort()
}

/** Takes the transaction-scoped advisory locks for contactLockKeys(). Must run inside a transaction. */
export async function lockContacts(db: { execute: (q: SQL) => Promise<unknown> }, keys: string[]) {
  for (const k of keys) await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${k}, 0))`)
}
