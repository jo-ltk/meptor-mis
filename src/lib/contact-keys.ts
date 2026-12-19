/**
 * One definition of "the same phone number / e-mail" for manual entry, editing and Excel import.
 *
 * Phone key: digits only, compared on the last 10 digits, so "+44 7700 900123", "07700 900123" and "7700900123"
 * all match (country code and trunk prefix ignored). Numbers with fewer than 7 digits are never matched.
 */
import { and, isNotNull, or, sql, type SQL, type AnyColumn } from "drizzle-orm"
import { PHONE_MIN_DIGITS } from "@/lib/phone"

export { PHONE_MAX_DIGITS, PHONE_MIN_DIGITS, phoneProblem } from "@/lib/phone"
const PHONE_KEY_DIGITS = 10

/** The comparable key for a phone number, or null when it is too short to match on. */
export function phoneKey(raw: unknown): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "")
  return digits.length >= PHONE_MIN_DIGITS ? digits.slice(-PHONE_KEY_DIGITS) : null
}

export function emailKey(raw: unknown): string | null {
  const e = String(raw ?? "")
    .trim()
    .toLowerCase()
  return e || null
}

/**
 * SQL expression matching a phone column against phoneKey().
 *
 * The expression must match migration 0054's expression index character for character
 * (leads_org_type_phone_digits_idx), or PostgreSQL cannot use the index and every duplicate check
 * sequentially scans the leads table evaluating regexp_replace per row. That means no coalesce()
 * wrapper and the digit count as a literal, not a bound parameter. A NULL phone yields NULL, which
 * never equals a key — the same result coalesce gave.
 */
export function phoneKeySql(column: AnyColumn): SQL {
  return sql`right(regexp_replace(${column}, '[^0-9]', '', 'g'), 10)`
}

/** SQL expression matching an e-mail column against emailKey(). Matches 0054's leads_org_type_email_lower_idx exactly (see phoneKeySql). */
export function emailKeySql(column: AnyColumn): SQL {
  return sql`lower(trim(${column}))`
}

/**
 * The duplicate-match condition for a leads row: same phone key or same e-mail key.
 * The IS NOT NULL guards match the partial indexes in 0054 (`WHERE phone IS NOT NULL`), and callers add
 * organisation + lead_type equality so the composite index can seek instead of scanning. Without 0054
 * applied the organisation equality still bounds the scan to one organisation's rows (leads_org_idx).
 */
export function duplicateContactCondition(
  columns: { phone: AnyColumn; email: AnyColumn },
  phone: string | null,
  email: string | null,
): SQL | undefined {
  return or(
    phone ? and(isNotNull(columns.phone), sql`${phoneKeySql(columns.phone)} = ${phone}`) : undefined,
    email ? and(isNotNull(columns.email), sql`${emailKeySql(columns.email)} = ${email}`) : undefined,
  )
}

/**
 * Serialises duplicate checks for the same contact details until the surrounding transaction ends, so two
 * simultaneous submissions of the same candidate cannot both pass the "does it already exist?" check.
 * Locks are taken in sorted order (no deadlock between a phone-first and an e-mail-first request).
 */
export function contactLockKeys(leadType: string, phone: string | null, email: string | null): string[] {
  return [phone ? `lead:${leadType}:p:${phone}` : null, email ? `lead:${leadType}:e:${email}` : null].filter((k): k is string => !!k).sort()
}

/**
 * Takes the transaction-scoped advisory locks for contactLockKeys() in ONE statement (one round trip,
 * however many keys), in the sorted order contactLockKeys produced. Must run inside a transaction.
 */
export async function lockContacts(db: { execute: (q: SQL) => Promise<unknown> }, keys: string[]) {
  if (keys.length === 0) return
  const list = sql.join(
    keys.map((k) => sql`${k}`),
    sql`, `,
  )
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(k, 0)) from unnest(array[${list}]::text[]) with ordinality as t(k, ord) order by ord`,
  )
}
