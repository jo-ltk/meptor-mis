// Client-safe: imported by forms in the browser as well as by server validation (via contact-keys).
export const PHONE_MIN_DIGITS = 7
export const PHONE_MAX_DIGITS = 15 // E.164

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

export const PHONE_TYPING = /^\+?[0-9\s().\-/]*$/

// Business Development records use a stricter pattern than recruitment leads (no "/"), see phoneField in the BD service.
export const BD_PHONE_TYPING = /^[0-9+()\-\s.]*$/
export function bdPhoneProblem(raw: string): string | null {
  return phoneProblem(raw) ?? (/[^0-9+()\-\s.]/.test(raw) ? "Use digits, spaces, +, ( ) and - only." : null)
}
