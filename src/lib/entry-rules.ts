/** The entry rules the forms check while typing. Without zod, so the browser does not download it; entry-validation.ts builds on these. */
import { isStaleServerAction, STALE_ACTION_MESSAGE } from "@/lib/stale-action"

const EMAIL = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/

/** Empty is fine (required-ness is the field's own rule). */
export function emailProblem(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  if (v.length > 254) return "Keep it under 254 characters."
  return EMAIL.test(v) ? null : "Enter a valid email address, like name@example.com."
}

/** Positions an employer wants to fill: empty, or 1 to 10,000 (the same limits as a vacancy). Used by the forms and the Excel import. */
export function positionsProblem(raw: string): string | null {
  const v = raw.trim()
  if (!v) return null
  if (!/^\d+$/.test(v)) return "Positions required must be a whole number, for example 5."
  if (Number(v) < 1) return "Positions required must be at least 1. Leave it empty if it is not known."
  return Number(v) > 10000 ? "Positions required cannot be more than 10,000. Check for an extra digit." : null
}

/**
 * The form message for a thrown save failure. Known user errors return as a result and never reach here;
 * a short plain message is shown as-is, a transport failure says so, and anything else (including Next's
 * masked production message and raw database text) is reported honestly as unexpected — never as a
 * connection problem by default.
 */
export function saveFailureMessage(error: unknown, ref = ""): string {
  if (isStaleServerAction(error)) return STALE_ACTION_MESSAGE
  if (error instanceof TypeError)
    return "Saving failed — the connection dropped. Your entries are still here; check your connection and try again."
  const message = error instanceof Error ? error.message.trim() : ""
  const plain =
    message.length > 0 &&
    message.length <= 300 &&
    !/NEXT_|digest|server components|minified react error|react\.dev\/errors|failed query|select |insert into|update |delete from|postgres|sqlstate|\b\d{5}\b/i.test(
      message,
    )
  return plain
    ? `${message} Your entries are still here.${ref}`
    : `Saving failed for an unexpected reason, so nothing was saved. Your entries are still here — try again, and tell your administrator if it keeps happening.${ref}`
}
