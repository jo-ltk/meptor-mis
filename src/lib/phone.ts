// Client-safe: imported by forms in the browser as well as by server validation (via contact-keys).
/** Fewest digits a stored number may have to be matched for duplicates (contact-keys). Typed numbers follow phoneProblem. */
export const PHONE_MIN_DIGITS = 7
export const PHONE_MAX_DIGITS = 15 // E.164

const PHONE_MESSAGE =
  "Enter a valid phone number: a 10-digit mobile (optionally with +91 or 0 in front), or + and the country code for numbers abroad."

/** Digits with an international "00" prefix removed, plus whether the value was written internationally. */
function phoneDigits(raw: string) {
  let digits = raw.replace(/\D/g, "")
  let international = raw.trim().startsWith("+")
  if (!international && digits.startsWith("00")) {
    international = true
    digits = digits.slice(2)
  }
  return { digits, international }
}

/**
 * Obvious placeholders (9000000999, 9999999999, 1234567890) are not real numbers staff can call.
 * Kept separate from the shape check: a CV that prints one still has a phone field to copy and
 * correct in the verify popup, even though saving that value is refused.
 */
export function isPlaceholderPhone(raw: string): boolean {
  const { digits } = phoneDigits(raw)
  const national = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits
  return /(\d)\1{5,}/.test(national) || national === "1234567890" || national === "0123456789"
}

/**
 * Shape-only validation: allowed characters and a whole number of digits, ignoring whether the
 * digits look like a placeholder. CV extraction uses this so the number as printed is shown to
 * staff (flagged to check) instead of silently vanishing from the filled-field count.
 */
export function phoneShapeProblem(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  if (!/^\+?[0-9\s().\-/]+$/.test(v)) return PHONE_MESSAGE
  const { digits, international } = phoneDigits(v)
  if (international) {
    if (digits.startsWith("91")) return digits.length === 12 ? null : PHONE_MESSAGE
    return digits.length >= 8 && digits.length <= PHONE_MAX_DIGITS ? null : PHONE_MESSAGE
  }
  // A national number is 10 digits and never starts with the trunk 0 ("0" + 9 digits is one digit short).
  if (digits.length === 10 && !digits.startsWith("0")) return null
  if (digits.length === 11 && digits.startsWith("0")) return null
  if (digits.length === 12 && digits.startsWith("91")) return null
  return PHONE_MESSAGE
}

/**
 * Validation for a typed phone number. Only digits, spaces, "+", "-", ".", "/" and brackets are allowed, and the digits
 * must form a whole number:
 * - Indian / national: exactly 10 digits ("98111 22233", "0484 234 5678" without the 0 is 10 too), or the same 10 digits
 *   after a trunk "0" (11 digits) or the "91" country code (12 digits, with or without "+").
 * - International: "+" (or "00") followed by the country code and number, 8–15 digits in all (E.164).
 * A 9-digit number (one digit missing) is refused. Returns an error message, or null when the value is empty or valid.
 */
export function phoneProblem(raw: string): string | null {
  if (raw.trim() && isPlaceholderPhone(raw)) return PHONE_MESSAGE
  return phoneShapeProblem(raw)
}

export const PHONE_TYPING = /^\+?[0-9\s().\-/]*$/

// Business Development records use a stricter pattern than recruitment leads (no "/"), see phoneField in the BD service.
export const BD_PHONE_TYPING = /^[0-9+()\-\s.]*$/
export function bdPhoneProblem(raw: string): string | null {
  return phoneProblem(raw) ?? (/[^0-9+()\-\s.]/.test(raw) ? "Use digits, spaces, +, ( ) and - only." : null)
}
