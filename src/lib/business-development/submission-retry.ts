/**
 * Retry guard for "create" forms (enquiry, quotation, invoice). A slow first save can outlive the form's save timeout
 * (src/lib/save-timeout.ts); staff then press Save again on the SAME form and, before this guard, got a second record.
 *
 * Each form mount sends a random `submissionKey` and a `submissionAttempt` counter (see
 * src/components/form/submission-key.ts). The first record of a key gets an id made from that key (submissionRecord), so
 * a second request of the same form finds it whatever its number is: the two requests of a double click can arrive in
 * either order. That request then gets the record this user already created from identical input within
 * RETRY_WINDOW_MINUTES instead of inserting again; changed input is a new record. The create transactions lock the parent
 * row (company / enquiry / work order) FOR UPDATE before this lookup, so a request that arrives while the first save is
 * still running waits for it and then sees its row, on any server instance. Fresh forms have their own key and never
 * dedupe, so deliberately identical records stay possible.
 *
 * Payments keep their stronger per-organisation idempotency-key column (bd_payments_org_idempotency_key_uq). The
 * submission key is recorded in the audit entry for traceability.
 */
import "server-only"
import { and, eq, gt, sql, type AnyColumn, type SQL } from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import type { Tx } from "@/db"
import { getCurrentOrgId } from "@/db/rls"
import { submissionRecordId } from "@/lib/submission-id"
import { notArchived } from "./shared"

export const RETRY_WINDOW_MINUTES = 30

export type SubmissionInput = { submissionKey?: string; submissionAttempt?: string | number }

export function submissionInfo(input: SubmissionInput) {
  return { key: String(input.submissionKey ?? "").trim().slice(0, 100) || null }
}

/**
 * Whether a request of this form already stored its record, and the id to store this one under. Call it after the parent row is locked.
 * The id is undefined (the database picks one) without a key, and when the key's own id is taken: that is a record with changed details.
 */
export async function submissionRecord(tx: Tx, table: PgTable & { id: PgColumn }, userId: string, key: string | null) {
  const id = submissionRecordId(getCurrentOrgId()!, userId, key)
  if (!id) return { id: undefined, stored: false }
  const [row] = await tx.select({ id: table.id }).from(table).where(eq(table.id, id))
  return row ? { id: undefined, stored: true } : { id, stored: false }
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
