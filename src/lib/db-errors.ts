/**
 * One shared classification for database save failures, so every form/API returns a stable code staff can
 * quote and logs can be searched by — instead of a blanket "unexpected reason" that hides whether the
 * pooler was full, a constraint refused the row, or something genuinely unknown happened.
 * Never includes query text, parameters, or form values.
 */
import { randomUUID } from "node:crypto"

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

const POOL_CODES = new Set(["XX000", "53300", "08000", "08001", "08003", "08004", "08006", "57P01", "57P02", "57P03"])
const DRIVER_POOL_CODES = new Set([
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
])

function codesOf(error: unknown): string[] {
  const codes: string[] = []
  let e: unknown = error
  for (let depth = 0; depth < 4 && e && typeof e === "object"; depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === "string") codes.push(code)
    e = (e as { cause?: unknown }).cause
  }
  return codes
}

export function classifyDbError(error: unknown): ClassifiedDbError {
  const codes = codesOf(error)
  const pgCode = codes.find((c) => /^[0-9A-Z]{5}$/.test(c))
  if (codes.some((c) => DRIVER_POOL_CODES.has(c)) || (pgCode && POOL_CODES.has(pgCode)))
    return { code: "DB_POOL_EXHAUSTED", pgCode, transient: true }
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
    case "55P03":
    case "40001":
    case "40P01":
      return { code: "DB_LOCKED", pgCode, transient: true }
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

/** Structured, value-free log line: entity, stable code, Postgres code, request id. */
export function logDbError(entity: string, error: unknown, requestId: string): ClassifiedDbError {
  const classified = classifyDbError(error)
  console.error(
    `[db] save failed entity=${entity} code=${classified.code} pg=${classified.pgCode ?? "-"} ref=${requestId} error=${error instanceof Error ? error.name : "UnknownError"}`,
  )
  return classified
}
