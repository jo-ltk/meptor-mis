import { getDb, type DbOrTx } from "@/db"
import { withUserContext } from "@/db/rls"
import { auditLogs } from "@/db/schema"

/**
 * Appends an audit entry. With real PostgreSQL the runtime role (meptor_app) is bound by the `audit_logs_insert` RLS policy:
 * the row must be attributed to the signed-in user. With no transaction, the insert runs in a short transaction
 * carrying a signed identity context. A supplied transaction must already be inside withUserContext().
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
    // Keep this insert atomic with its caller; the outer transaction must carry the signed identity token.
    await db.insert(auditLogs).values(row)
  } else if (db && inTransaction) {
    await db.insert(auditLogs).values(row)
  } else if (row.userId) {
    await withUserContext(row.userId, (tx) => tx.insert(auditLogs).values(row))
  } else {
    await getDb().insert(auditLogs).values(row)
  }
}
