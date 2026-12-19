import "server-only"
import { NextResponse } from "next/server"
import { ImportError } from "@/lib/imports/service"
import { FileRejectedError } from "@/lib/imports/parse"
import { PermissionError, SessionEndedError, getCurrentUser, withRequestUser } from "@/lib/session"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { z } from "zod"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { OnboardingStateError } from "@/lib/onboarding/service"
import type { Tx } from "@/db"
import { RateLimitedError } from "@/lib/rate-limit"
import { BodyTooLargeError } from "@/lib/json-body"
import { EntryFieldError, entryDbErrorMessage, type FieldErrors } from "@/lib/entry-validation"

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
  if (e instanceof z.ZodError) return e.issues[0]?.message ?? "Check the form values and try again."
  const dbError = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } }
  const code = dbError?.code ?? dbError?.cause?.code
  if (code === "23505")
    return dbError?.constraint?.includes("payment_reference") || dbError?.cause?.constraint?.includes("payment_reference")
      ? "That payment reference is already used for this company."
      : "A record with one of these unique values already exists."
  if (code === "23503") return "A related record is no longer available. Refresh and try again."
  if (code === "23514")
    return "These values break a financial or data rule (for example a zero or negative amount). Check the form and try again."
  const dbMessage = entryDbErrorMessage(e)
  if (dbMessage) return dbMessage
  // Do not emit raw database errors or request objects: drivers may attach SQL, row data or credentials.
  console.error("[api] unhandled error", e instanceof Error ? e.name : "UnknownError", safeErrorFacts(e))
  return "Something went wrong. Please try again, and contact your administrator if it keeps happening."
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

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string; fields?: FieldErrors }

export async function runAction<T>(fn: (tx: Tx) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getCurrentUser()
    if (!user) throw new SessionEndedError()
    return { ok: true, data: await withRequestUser(user, () => withActiveOrganisationContext(user.id, user.activeOrganisationId, fn)) }
  } catch (e) {
    // Field errors ride along so entry forms can mark the exact field instead of only showing a banner.
    return { ok: false, error: friendlyError(e), ...(e instanceof EntryFieldError ? { fields: e.fields } : {}) }
  }
}
