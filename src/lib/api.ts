import "server-only"
import { NextResponse } from "next/server"
import { ImportError } from "@/lib/imports/service"
import { FileRejectedError } from "@/lib/imports/parse"
import { PermissionError, SessionEndedError, getCurrentUser, withRequestUser } from "@/lib/session"
import { organisationSteps, withActiveOrganisationContext } from "@/lib/organisation-context"
import { z } from "zod"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { OnboardingStateError } from "@/lib/onboarding/service"
import type { Transactions, Tx } from "@/db"
import { RateLimitedError } from "@/lib/rate-limit"
import { BodyTooLargeError } from "@/lib/json-body"
import { EntryFieldError, entryDbErrorMessage, type FieldErrors } from "@/lib/entry-validation"
import { errorRef, logDbError, newRequestId } from "@/lib/db-errors"
import { withRepeatableSave, withSaveDeadline } from "@/lib/save-deadline"

/** Zod's built-in wording ("Too small: expected string to have >=1 characters"); messages a schema author wrote never match. */
const ZOD_DEFAULT_MESSAGE = /^(Too small|Too big|Invalid input|Invalid (string|option|format|UUID|email|number|date|key|value))/i

/** "invoiceNumber" -> "Invoice number" (the last named segment of the issue path). */
function fieldLabel(path: readonly PropertyKey[]): string {
  const name = [...path].reverse().find((p): p is string => typeof p === "string")
  if (!name) return "This field"
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** One plain sentence for the first problem: the schema author's own message, else a field-named rewrite of Zod's default. */
export function zodMessage(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return "Check the form values and try again."
  if (!ZOD_DEFAULT_MESSAGE.test(issue.message)) return issue.message
  const label = fieldLabel(issue.path)
  if (issue.code === "too_small") {
    const min = Number(issue.minimum)
    return issue.origin === "string" && min <= 1 ? `${label} is required.` : issue.origin === "string" ? `${label} is too short (at least ${min} characters).` : `${label} is too small.`
  }
  if (issue.code === "too_big") return issue.origin === "string" ? `${label} is too long (at most ${Number(issue.maximum)} characters).` : `${label} is too large.`
  if (issue.code === "invalid_type") return `${label} is required.`
  return `${label} is not valid. Check it and try again.`
}

/** Convert any error into a plain, non-technical message (never SQL / stack traces). */
export function friendlyError(e: unknown): string {
  if (
    e instanceof PermissionError ||
    e instanceof ImportError ||
    e instanceof FileRejectedError ||
    e instanceof BusinessRuleError ||
    e instanceof OnboardingStateError ||
    e instanceof RateLimitedError ||
    e instanceof BodyTooLargeError ||
    e instanceof EntryFieldError
  )
    return e.message
  if (e instanceof z.ZodError) return zodMessage(e)
  const dbError = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } }
  const code = dbError?.code ?? dbError?.cause?.code
  if (code === "23505")
    return dbError?.constraint?.includes("payment_reference") || dbError?.cause?.constraint?.includes("payment_reference")
      ? "That payment reference is already used for this company."
      : "A record with one of these unique values already exists."
  if (code === "23503") return "A related record is no longer available. Refresh and try again."
  if (code === "23514")
    return "These values break a financial or data rule (for example a zero or negative amount). Check the form and try again."
  const requestId = newRequestId()
  const classified = logDbError("api", e, requestId)
  const ref = errorRef(classified.code, requestId)
  const dbMessage = entryDbErrorMessage(e, ref)
  if (dbMessage) return dbMessage
  // Do not emit raw database errors or request objects: drivers may attach SQL, row data or credentials.
  console.error("[api] unhandled error", e instanceof Error ? e.name : "UnknownError", safeErrorFacts(e), `ref=${requestId}`)
  return `Something went wrong. Please try again, and contact your administrator if it keeps happening.${ref}`
}

/**
 * What a log needs to tell an unhandled failure apart without leaking data: the Postgres error code and its server message
 * (for example `column "x" does not exist`, `permission denied for table y`), plus the object names Postgres reports.
 * Never the query text, parameters or the driver's wrapper message (Drizzle's "Failed query: … params: …" carries row values).
 */
export function safeErrorFacts(e: unknown): Record<string, string> {
  const facts: Record<string, string> = {}
  const pg = (e as { cause?: unknown } | null)?.cause ?? e
  const o = (pg ?? {}) as Record<string, unknown>
  for (const k of ["code", "constraint", "table", "column", "routine", "schema"]) if (typeof o[k] === "string") facts[k] = o[k] as string
  // A Postgres server error (it has a SQLSTATE code) carries its own short message without the parameters,
  // except data exceptions (class 22), which quote the rejected input ('invalid input syntax for type integer: "…"').
  if (facts.code?.startsWith("22")) return facts
  if (facts.code && typeof o.message === "string") facts.message = o.message.slice(0, 300)
  else if (e instanceof Error && !/Failed query/i.test(e.message)) facts.message = e.message.slice(0, 300)
  return facts
}

export function apiError(e: unknown) {
  const status =
    e instanceof BodyTooLargeError
      ? 413
      : e instanceof RateLimitedError
        ? 429
        : (e as { name?: string } | null)?.name === "SessionEndedError"
          ? 401
          : e instanceof PermissionError
            ? 403
            : e instanceof ImportError || e instanceof FileRejectedError || e instanceof BusinessRuleError || e instanceof z.ZodError
              ? 400
              : 500
  return NextResponse.json({ error: friendlyError(e) }, { status })
}

/**
 * The answer of a route that failed: signed out (401), not allowed (403) and a bad page cursor (400) say so themselves. For everything else
 * the caller gets `message` and the reason only goes to the log.
 */
export function routeError(e: unknown, message = "Internal server error.", status = 500) {
  const own = e instanceof Error ? e.message : ""
  if ((e as { name?: string } | null)?.name === "SessionEndedError") return NextResponse.json({ error: own }, { status: 401 })
  // The database checks the platform administrator once more, and then the error is its own.
  if (e instanceof PermissionError || own.includes("Platform administrator")) return NextResponse.json({ error: own }, { status: 403 })
  if ((e as { name?: string } | null)?.name === "InvalidCursorError") return NextResponse.json({ error: own }, { status: 400 })
  console.error(`[api] ${message}`, safeErrorFacts(e))
  return NextResponse.json({ error: message }, { status })
}

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string; fields?: FieldErrors }

/**
 * runAction for a create: answers within 10 seconds, and a first run that got no answer is repeated once (withRepeatableSave). Only for
 * work that finds the record its first run stored: a submission key, a payment key, or an id the form chose.
 */
export async function runCreateAction<T>(key: string | null | undefined, fn: (tx: Tx) => Promise<T>): Promise<ActionResult<T>> {
  if (!key) return runAction(fn)
  try {
    return { ok: true, data: await withRepeatableSave(() => asSignedInUser(fn)) }
  } catch (e) {
    return failedAction(e)
  }
}

async function asSignedInUser<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const user = await getCurrentUser()
  if (!user) throw new SessionEndedError()
  return withRequestUser(user, () => withActiveOrganisationContext(user.id, user.activeOrganisationId, fn))
}

// Field errors ride along so entry forms can mark the exact field instead of only showing a banner.
const failedAction = (e: unknown): { ok: false; error: string; fields?: FieldErrors } => ({
  ok: false,
  error: friendlyError(e),
  ...(e instanceof EntryFieldError ? { fields: e.fields } : {}),
})

/** How long any ordinary action may take on the server before staff get an answer. The browser waits 3 s longer (use-action.ts). */
export const ACTION_DEADLINE_MS = 12_000
export const ACTION_STOPPED_MESSAGE =
  "The server took too long, so this was stopped. Reload the page to see whether the change was saved, then try again if it was not."

/**
 * A signed-in action in one organisation transaction. It always answers: work that is still running at the deadline is rolled back
 * (db/rls.ts) and its connection replaced, so the next try does not wait behind it. `deadlineMs: null` is for work that is long by
 * nature (an import, a file upload, a password hash through another service).
 */
export async function runAction<T>(
  fn: (tx: Tx) => Promise<T>,
  { deadlineMs = ACTION_DEADLINE_MS }: { deadlineMs?: number | null } = {},
): Promise<ActionResult<T>> {
  try {
    const work = () => asSignedInUser(fn)
    return { ok: true, data: await (deadlineMs === null ? work() : withSaveDeadline(work, { ms: deadlineMs, message: ACTION_STOPPED_MESSAGE })) }
  } catch (e) {
    return failedAction(e)
  }
}

/**
 * A signed-in action that is long by nature (an import). Unlike runAction it opens no transaction of its own: `fn` opens short ones with
 * `steps.transaction`, and does slow work such as reading a file between them, so other requests on this instance are not kept waiting.
 */
export async function runLongAction<T>(fn: (steps: Transactions) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getCurrentUser()
    if (!user) throw new SessionEndedError()
    return { ok: true, data: await withRequestUser(user, async () => fn(await organisationSteps(user.id, user.activeOrganisationId))) }
  } catch (e) {
    return failedAction(e)
  }
}
