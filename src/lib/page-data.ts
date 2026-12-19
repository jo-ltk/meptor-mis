import "server-only"
import { and, asc, count, desc, eq, sql } from "drizzle-orm"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { getSettings } from "@/lib/settings"
import { resolveAuditNames } from "@/lib/audit-labels"
import * as s from "@/db/schema"
import { finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending } from "@/lib/pagination"

export const IMPORT_HISTORY_PAGE_SIZE = 100
export const AUDIT_PAGE_SIZE = 50

export async function loadImportHistoryData(userId: string, cursor: string | null | undefined, activeOrganisationId?: string | null) {
  return withActiveOrganisationContext(userId, activeOrganisationId, async (tx) => {
    const settings = await getSettings(tx)
    const { dir, cursor: cur } = parseDirCursor(cursor)
    const [totalRow] = await tx.select({ total: count() }).from(s.importBatches)
    const back = queryDescending(true, dir)
    const fetched = await tx
      .select({ b: s.importBatches, by: s.user.name, ck: sql<string>`${s.importBatches.uploadedAt}::text` })
      .from(s.importBatches)
      .leftJoin(s.user, eq(s.user.id, s.importBatches.uploadedBy))
      .where(keysetPredicate(s.importBatches.uploadedAt, s.importBatches.id, cur, dir, true, "timestamptz"))
      .orderBy(
        back ? desc(s.importBatches.uploadedAt) : asc(s.importBatches.uploadedAt),
        back ? desc(s.importBatches.id) : asc(s.importBatches.id),
      )
      .limit(IMPORT_HISTORY_PAGE_SIZE + 1)
    const page = finishKeysetPage(
      fetched,
      IMPORT_HISTORY_PAGE_SIZE,
      dir,
      !!cur,
      (r) => r.ck,
      (r) => r.b.id,
    )
    return { settings, rows: page.rows, total: totalRow?.total ?? 0, nextCursor: page.nextCursor, prevCursor: page.prevCursor }
  })
}

export async function loadAuditPageData(userId: string, cursor: string | null | undefined, activeOrganisationId?: string | null) {
  return withActiveOrganisationContext(userId, activeOrganisationId, async (tx) => {
    const settings = await getSettings(tx)
    const { dir, cursor: cur } = parseDirCursor(cursor)
    const back = queryDescending(true, dir)
    const fetched = await tx
      .select({ a: s.auditLogs, ck: sql<string>`${s.auditLogs.createdAt}::text` })
      .from(s.auditLogs)
      .where(and(keysetPredicate(s.auditLogs.createdAt, s.auditLogs.id, cur, dir, true, "timestamptz", "bigint")))
      .orderBy(back ? desc(s.auditLogs.createdAt) : asc(s.auditLogs.createdAt), back ? desc(s.auditLogs.id) : asc(s.auditLogs.id))
      .limit(AUDIT_PAGE_SIZE + 1)
    const page = finishKeysetPage(
      fetched,
      AUDIT_PAGE_SIZE,
      dir,
      !!cur,
      (r) => r.ck,
      (r) => String(r.a.id),
    )
    const rows = page.rows.map((r) => r.a)
    // Readable record names for this page only (one query per record type shown).
    const names = await resolveAuditNames(tx, rows)
    return { settings, rows, names, nextCursor: page.nextCursor, prevCursor: page.prevCursor }
  })
}
