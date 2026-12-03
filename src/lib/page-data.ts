import "server-only"
import { count, desc, eq } from "drizzle-orm"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { getSettings } from "@/lib/settings"
import * as s from "@/db/schema"

export const IMPORT_HISTORY_PAGE_SIZE = 100
export const AUDIT_LOG_LIMIT = 2000

export async function loadImportHistoryData(userId: string, page: number, activeOrganisationId?: string | null) {
  return withActiveOrganisationContext(userId, activeOrganisationId, async (tx) => {
    const settings = await getSettings(tx)
    const [totalRow] = await tx.select({ total: count() }).from(s.importBatches)
    const rows = await tx
      .select({ b: s.importBatches, by: s.user.name })
      .from(s.importBatches)
      .leftJoin(s.user, eq(s.user.id, s.importBatches.uploadedBy))
      .orderBy(desc(s.importBatches.uploadedAt))
      .limit(IMPORT_HISTORY_PAGE_SIZE)
      .offset((page - 1) * IMPORT_HISTORY_PAGE_SIZE)
    return { settings, rows, total: totalRow?.total ?? 0 }
  })
}

export async function loadAuditPageData(userId: string, activeOrganisationId?: string | null) {
  return withActiveOrganisationContext(userId, activeOrganisationId, async (tx) => {
    const settings = await getSettings(tx)
    const rows = await tx.select().from(s.auditLogs).orderBy(desc(s.auditLogs.createdAt)).limit(AUDIT_LOG_LIMIT)
    return { settings, rows }
  })
}
