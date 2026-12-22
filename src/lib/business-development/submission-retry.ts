/**
 * Retry guard for "create" forms (enquiry, quotation, invoice). A slow first save can outlive the form's save timeout
 * (src/lib/save-timeout.ts); staff then press Save again on the SAME form and, before this guard, got a second record.
 *
 * Each form mount sends a random `submissionKey` and a `submissionAttempt` counter (see
 * src/components/form/submission-key.ts). Attempt 1 always creates. A later attempt from the same form first looks for
 * the record this user already created from identical input within RETRY_WINDOW_MINUTES and returns it instead of
 * inserting again. The create transactions lock the parent row (company / enquiry / work order) FOR UPDATE before
 * this lookup, so a retry that arrives while the first save is still running waits for it and then sees its row,
 * on any server instance. Fresh forms (attempt 1) never dedupe, so deliberately identical records stay possible.
 *
 * Payments keep their stronger per-organisation idempotency-key column (bd_payments_org_idempotency_key_uq). The
 * submission key is recorded in the audit entry for traceability; storing it on the records needs a migration.
 */
import "server-only"
import { and, eq, gt, sql, type AnyColumn, type SQL } from "drizzle-orm"
import { isRepeatedSave } from "@/lib/save-deadline"
import { notArchived } from "./shared"

export const RETRY_WINDOW_MINUTES = 30

export type SubmissionInput = { submissionKey?: string; submissionAttempt?: string | number }

export function submissionInfo(input: SubmissionInput) {
  const key = String(input.submissionKey ?? "").trim().slice(0, 100) || null
  const attempt = Number(input.submissionAttempt)
  return { key, retry: key !== null && ((Number.isInteger(attempt) && attempt > 1) || isRepeatedSave()) }
}

/** Null-safe equality (`a IS NOT DISTINCT FROM b`), so blank optional fields match each other. */
export const same = (column: AnyColumn, value: unknown): SQL => sql`${column} is not distinct from ${value ?? null}`

/** Rows this user created inside the retry window that are still live. */
export function createdRecentlyBy(
  table: { createdBy: AnyColumn; createdAt: AnyColumn; archivedAt: AnyColumn },
  userId: string,
): SQL | undefined {
  return and(
    eq(table.createdBy, userId),
    gt(table.createdAt, sql`now() - interval '${sql.raw(String(RETRY_WINDOW_MINUTES))} minutes'`),
    notArchived(table.archivedAt),
  )
}
