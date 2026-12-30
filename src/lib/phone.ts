// Client-safe: imported by forms in the browser as well as by server validation (via contact-keys).
/** Fewest digits a stored number may have to be matched for duplicates (contact-keys). Typed numbers follow phoneProblem. */
export const PHONE_MIN_DIGITS = 7
export const PHONE_MAX_DIGITS = 15 // E.164

const PHONE_MESSAGE =
  "Enter a valid phone number: a 10-digit mobile (optionally with +91 or 0 in front), or + and the country code for numbers abroad."
const PLACEHOLDER_MESSAGE =
  "Enter a valid phone number: this one looks made up (one digit six or more times in a row, or digits in counting order). Leave it empty if you do not have the number."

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

/** Every digit one more (or one less) than the one before it, 9 being followed by 0: 9876543210, 1234567890, 2345678901. */
function isSequential(digits: string) {
  return [1, 9].some((step) => [...digits].every((d, i) => i === 0 || (Number(digits[i - 1]) + step) % 10 === Number(d)))
}

/**
 * Obvious placeholders (9000000999, 9999999999, 1234567890, 9876543210) are not real numbers staff can call.
 * Kept separate from the shape check: a CV that prints one still has a phone field to copy and
 * correct in the verify popup, even though saving that value is refused.
 */
export function isPlaceholderPhone(raw: string): boolean {
  const { digits } = phoneDigits(raw)
  const national =
    (digits.startsWith("91") && digits.length === 12) ? digits.slice(2) : digits.startsWith("0") && digits.length === 11 ? digits.slice(1) : digits
  return /(\d)\1{5,}/.test(national) || (national.length >= 9 && isSequential(national))
}

const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0x0d66, 0xff10] // Arabic-Indic, Persian, Devanagari, Malayalam, full-width

/**
 * Numbers as documents print them, in the characters a phone field accepts: other scripts' digits, typographic dashes and invisible
 * characters between digits ("99999\u201199994") made a number that is plainly on the page unreadable.
 */
export function plainDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u0d66-\u0d6f\uff10-\uff19]/g, (c) => {
      const code = c.charCodeAt(0)
      return String(code - DIGIT_ZEROS.findLast((zero) => zero <= code)!)
    })
    .replace(/\uff0b/g, "+")
    .replace(/(?<=\d)[\u200b-\u200f\u2060\ufeff\u00ad]+(?=\d)/g, "")
    .replace(/[\u200b\u2060\ufeff]/g, " ")
    .replace(/(?<=\d\s?)[\u2010-\u2015\u2212](?=\s?\d)/g, "-")
}

const BIDI_AND_INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g
/** Bracketed labels with words in them, "(WhatsApp)" or "(Mobile)". Brackets with only digits, such as an area code "(0484)", stay. */
const LABEL = /\([^()]*\p{L}[^()]*\)/gu
const NUMBER_RUN = /\+?\d(?:[\d\s().\-]*\d)?/g

/**
 * The phone number a spreadsheet cell holds. Exported and pasted cells often carry more than the number: a label
 * ("98410 72316 (WhatsApp)"), a second number ("+91 98410 72316 / 98410 11223"), a float's ".0" ("9841072316.0"), an invisible
 * mark before the "+", or "00" for "+". The first number is kept; `extra` counts the others and `clean` is false when words
 * were in the cell. Null when the cell has no number at all.
 */
export function phoneFromCell(raw: unknown): { phone: string; extra: number; clean: boolean } | null {
  const text = plainDigits(String(raw ?? ""))
    .replace(BIDI_AND_INVISIBLE, "")
    .replace(LABEL, " ")
    .replace(/\.0+\s*$/, "")
  const runs = text.match(NUMBER_RUN) ?? []
  const first = runs[0]
  if (!first) return null
  let digits = first.replace(/\D/g, "")
  let plus = first.startsWith("+")
  if (!plus && digits.startsWith("00")) {
    plus = true
    digits = digits.slice(2)
  }
  return { phone: (plus ? "+" : "") + digits, extra: runs.length - 1, clean: !/\p{L}/u.test(text) }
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
  // Shape first: "000000" is too short before it is made up.
  return phoneShapeProblem(raw) ?? (raw.trim() && isPlaceholderPhone(raw) ? PLACEHOLDER_MESSAGE : null)
}

export const PHONE_TYPING = /^\+?[0-9\s().\-/]*$/

// Business Development records use a stricter pattern than recruitment leads (no "/"), see phoneField in the BD service.
export const BD_PHONE_TYPING = /^[0-9+()\-\s.]*$/
export function bdPhoneProblem(raw: string): string | null {
  return phoneProblem(raw) ?? (/[^0-9+()\-\s.]/.test(raw) ? "Use digits, spaces, +, ( ) and - only." : null)
}
