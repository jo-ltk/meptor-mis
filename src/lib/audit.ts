import { getDb, type DbOrTx } from "@/db"
import { auditLogs } from "@/db/schema"

export async function audit(
  entry: { userId?: string | null; userEmail?: string | null; action: string; entity?: string; entityId?: string | null; details?: Record<string, unknown> },
  db: DbOrTx = getDb()
) {
  await db.insert(auditLogs).values({
    userId: entry.userId ?? null,
    userEmail: entry.userEmail ?? null,
    action: entry.action,
    entity: entry.entity ?? null,
    entityId: entry.entityId ?? null,
    details: entry.details ?? null,
  })
}
