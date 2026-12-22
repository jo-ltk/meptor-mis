/**
 * The one definition of "the database or its pooler was briefly unavailable; the same work can succeed a moment later".
 * Shared by the retry (db-retry.ts), the error code staff quote (db-errors.ts) and the form message (entry-validation.ts), which
 * used to keep three different lists: a code missing from one of them was not retried and reached the form as "UNKNOWN".
 * Pure: entry-validation.ts is also used in the browser.
 */

/** Driver/pooler codes of a connection that died, or could not be made (postgres.js word codes, Node socket codes). */
const CONNECTION_CODES = new Set([
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
])

/** Pool exhaustion, connection failure or shutdown, and a transaction pooler that moved the session to another backend. */
const UNAVAILABLE_SQLSTATES = new Set([
  "XX000", // internal_error: pooler session limit (EMAXCONNSESSION) surfaces as this
  "53300", // too_many_connections
  "08000", // connection_exception
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08004", // sqlserver_rejected_establishment_of_sqlconnection
  "08006", // connection_failure
  "08007", // transaction_resolution_unknown
  "08P01", // protocol_violation: the pooler answered with another client's statement
  "26000", // invalid_sql_statement_name: the prepared statement lives on another pooled backend
  "57P01", // admin_shutdown: pooler dropped the connection mid-save
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "57P05", // idle_session_timeout
  "25P03", // idle_in_transaction_session_timeout
])

/** Another transaction was in the way. */
const LOCK_SQLSTATES = new Set([
  "40001", // serialization_failure
  "40P01", // deadlock_detected
  "55P03", // lock_not_available
])

/** What poolers and drivers say when they attach no code at all. Only read when the error carries no code. */
const CONNECTION_MESSAGE =
  /EMAXCONN|max(?:imum)? clients|too many (?:clients|connections)|connection (?:terminated|closed|reset|refused|timed? ?out)|socket hang up|server closed the connection/i

const MAX_DEPTH = 6

/** The error, its causes, and the attempts inside an AggregateError (Node reports a failed dual-stack connect that way). */
function chain(error: unknown, depth = 0): object[] {
  if (!error || typeof error !== "object" || depth >= MAX_DEPTH) return []
  const { cause, errors } = error as { cause?: unknown; errors?: unknown }
  return [error, ...(Array.isArray(errors) ? errors.flatMap((e) => chain(e, depth + 1)) : []), ...chain(cause, depth + 1)]
}

export function errorCodes(error: unknown): string[] {
  return chain(error)
    .map((e) => (e as { code?: unknown }).code)
    .filter((c): c is string => typeof c === "string")
}

/**
 * "unavailable": pool full, connection lost or refused. "locked": another transaction was in the way. Null: not transient.
 * Deliberately not 57014 (statement timeout: repeating a too-slow statement repeats the wait) and never constraint or
 * permission codes (23505, 42501, …), which a retry cannot fix.
 */
export function transientKind(error: unknown): "unavailable" | "locked" | null {
  const codes = errorCodes(error)
  if (codes.some((c) => CONNECTION_CODES.has(c) || UNAVAILABLE_SQLSTATES.has(c))) return "unavailable"
  if (codes.some((c) => LOCK_SQLSTATES.has(c))) return "locked"
  if (codes.some((c) => /^[0-9A-Z]{5}$/.test(c))) return null
  return chain(error).some((e) => {
    const message = (e as { message?: unknown }).message
    // Drizzle's own wrapper quotes the statement and its values: never matched against.
    return typeof message === "string" && !/^Failed query/i.test(message) && CONNECTION_MESSAGE.test(message)
  })
    ? "unavailable"
    : null
}
