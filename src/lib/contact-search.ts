// Client-safe (no database imports): used by the lead list on the server and by the search box in the browser.
import { PHONE_MIN_DIGITS } from "@/lib/phone"

/** Characters a typed phone number may contain: digits, spaces, "+", "-", ".", "/" and brackets. */
const PHONE_QUERY = /^\+?[0-9\s().\-/]+$/

/**
 * What a search box query means for contact matching. An e-mail ("@") or a phone-shaped query (digits and separators,
 * at least PHONE_MIN_DIGITS digits) is matched exactly against the stored contact using the same keys as the duplicate
 * check (contact-keys: e-mail trimmed + lower-case; phone compared on its last 10 digits, so "+91 98111-22233",
 * "(98111) 22233" and "9811122233" are the same number). Anything else is a plain text search.
 *
 * The keys must stay equal to emailKey() / phoneKey() in contact-keys (tests/contact-search.test.ts checks this).
 */
export function contactSearchKeys(raw: string): { email: string | null; phone: string | null } {
  const q = String(raw ?? "").trim()
  if (!q) return { email: null, phone: null }
  if (q.includes("@")) return { email: q.toLowerCase(), phone: null }
  if (!PHONE_QUERY.test(q)) return { email: null, phone: null }
  const digits = q.replace(/\D/g, "")
  return { email: null, phone: digits.length >= PHONE_MIN_DIGITS ? digits.slice(-10) : null }
}

/** True when the query is matched as an exact e-mail or phone (not by "contains" on the text columns shown in the list). */
export function isContactSearch(raw: string): boolean {
  const k = contactSearchKeys(raw)
  return !!(k.email || k.phone)
}
