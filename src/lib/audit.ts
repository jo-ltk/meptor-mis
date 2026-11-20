import { sql } from "drizzle-orm"
import { getDb, type DbOrTx } from "@/db"
import { withUserContext } from "@/db/rls"
import { auditLogs } from "@/db/schema"

/**
 * Appends an audit entry. With real PostgreSQL the runtime role (meptor_app) is bound by the `audit_logs_insert` RLS policy:
 * the row must be attributed to the signed-in user (app.user_id). When the caller did not pass a transaction, the insert
 * therefore runs in a short transaction carrying the verified user id (server-supplied, never client input).
 * A caller-supplied open transaction gets the same verified id set transaction-locally.
 */
export async function audit(
  entry: { userId?: string | null; userEmail?: string | null; action: string; entity?: string; entityId?: string | null; details?: Record<string, unknown> },
  db?: DbOrTx
) {
  const row = {
    userId: entry.userId ?? null,
    userEmail: entry.userEmail ?? null,
    action: entry.action,
    entity: entry.entity ?? null,
    entityId: entry.entityId ?? null,
    details: entry.details ?? null,
  }
  const inTransaction = db && "rollback" in db
  if (db && inTransaction && row.userId) {
    // An open transaction supplied by the caller: bind the verified user id to it (transaction-local, discarded at COMMIT/ROLLBACK).
    await db.execute(sql`select set_config('app.user_id', ${row.userId}, true)`)
    await db.insert(auditLogs).values(row)
  } else if (db && inTransaction) {
    await db.insert(auditLogs).values(row)
  } else if (row.userId) {
    await withUserContext(row.userId, (tx) => tx.insert(auditLogs).values(row))
  } else {
    await getDb().insert(auditLogs).values(row)
  }
}
