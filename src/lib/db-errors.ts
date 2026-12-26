/**
 * One shared classification for database save failures, so every form/API returns a stable code staff can
 * quote and logs can be searched by — instead of a blanket "unexpected reason" that hides whether the
 * pooler was full, a constraint refused the row, or something genuinely unknown happened.
 * Never includes query text, parameters, or form values.
 */
import { randomUUID } from "node:crypto"
import { errorCodes, transientKind } from "@/lib/db-transient"

export type DbErrorCode =
  | "DB_POOL_EXHAUSTED"
  | "DB_TIMEOUT"
  | "UNIQUE_VIOLATION"
  | "FK_VIOLATION"
  | "VALIDATION"
  | "DB_PERMISSION"
  | "DB_SCHEMA_PENDING"
  | "DB_LOCKED"
  | "UNKNOWN"

export type ClassifiedDbError = { code: DbErrorCode; pgCode?: string; transient: boolean }

export function classifyDbError(error: unknown): ClassifiedDbError {
  const pgCode = errorCodes(error).find((c) => /^[0-9A-Z]{5}$/.test(c))
  const transient = transientKind(error)
  if (transient === "unavailable") return { code: "DB_POOL_EXHAUSTED", pgCode, transient: true }
  if (transient === "locked") return { code: "DB_LOCKED", pgCode, transient: true }
  switch (pgCode) {
    case "57014":
      return { code: "DB_TIMEOUT", pgCode, transient: false }
    case "23505":
      return { code: "UNIQUE_VIOLATION", pgCode, transient: false }
    case "23503":
      return { code: "FK_VIOLATION", pgCode, transient: false }
    case "42501":
      return { code: "DB_PERMISSION", pgCode, transient: false }
    case "42P01":
    case "42883":
    case "42703":
      return { code: "DB_SCHEMA_PENDING", pgCode, transient: false }
    default:
      if (pgCode?.startsWith("22") || pgCode === "23514") return { code: "VALIDATION", pgCode, transient: false }
      return { code: "UNKNOWN", pgCode, transient: false }
  }
}

/** Short correlation id shown to staff and written to the server log with the same value. */
export function newRequestId(): string {
  return randomUUID().slice(0, 8)
}

export function errorRef(code: DbErrorCode, requestId: string): string {
  return ` (ref: ${code} · ${requestId})`
}

/**
 * What identifies a failure nobody classified: the class name and code of the error and each of its causes (for example
 * "APIError:INTERNAL_SERVER_ERROR>DrizzleQueryError>TypeError"). Never a message, which can quote what was typed.
 */
export function errorTrail(error: unknown): string {
  const parts: string[] = []
  let e: unknown = error
  for (let depth = 0; depth < 6 && e && typeof e === "object"; depth++) {
    const { code, cause } = e as { code?: unknown; cause?: unknown }
    const name = e instanceof Error ? e.name || e.constructor.name : "Object"
    parts.push(typeof code === "string" && /^\w{1,40}$/.test(code) ? `${name}:${code}` : name)
    e = cause
  }
  return parts.join(">") || "UnknownError"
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

/** Structured, value-free log line: entity, stable code, Postgres code, request id, error classes. */
export function logDbError(entity: string, error: unknown, requestId: string): ClassifiedDbError {
  const classified = classifyDbError(error)
  console.error(
    `[db] save failed entity=${entity} code=${classified.code} pg=${classified.pgCode ?? "-"} ref=${requestId} error=${errorTrail(error)}`,
  )
  return classified
}
