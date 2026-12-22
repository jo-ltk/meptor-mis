import "server-only"
import { and, asc, count, desc, eq, sql } from "drizzle-orm"
import { getCurrentOrgId } from "@/db/rls"
import { organisationPageData } from "@/lib/organisation-context"
import { getSettings } from "@/lib/settings"
import { resolveAuditNames } from "@/lib/audit-labels"
import * as s from "@/db/schema"
import { finishKeysetPage, keysetPredicate, parseDirCursor, queryDescending } from "@/lib/pagination"

export const IMPORT_HISTORY_PAGE_SIZE = 100
/** Bounded page: 25 rows, each with details capped in SQL below, so one page can never pull megabytes of JSON. */
export const AUDIT_PAGE_SIZE = 25
/** Details larger than this are replaced in SQL by a short note (the full JSON stays in the database). */
export const AUDIT_DETAILS_MAX_BYTES = 8192

export async function loadImportHistoryData(userId: string, cursor: string | null | undefined, activeOrganisationId?: string | null) {
  return organisationPageData("import-history", { id: userId, activeOrganisationId }, [cursor ?? ""], async (tx) => {
    const { dir, cursor: cur } = parseDirCursor(cursor)
    const back = queryDescending(true, dir)
    // Independent reads issued together: pipelined on the one pooled connection, so the page
    // waits one round trip for all three instead of three sequential ones.
    const [settings, [totalRow], fetched] = await Promise.all([
      getSettings(tx),
      tx.select({ total: count() }).from(s.importBatches),
      tx
        .select({ b: s.importBatches, by: s.user.name, ck: sql<string>`${s.importBatches.uploadedAt}::text` })
        .from(s.importBatches)
        .leftJoin(s.user, eq(s.user.id, s.importBatches.uploadedBy))
        .where(keysetPredicate(s.importBatches.uploadedAt, s.importBatches.id, cur, dir, true, "timestamptz"))
        .orderBy(
          back ? desc(s.importBatches.uploadedAt) : asc(s.importBatches.uploadedAt),
          back ? desc(s.importBatches.id) : asc(s.importBatches.id),
        )
        .limit(IMPORT_HISTORY_PAGE_SIZE + 1),
    ])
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
  return organisationPageData("audit", { id: userId, activeOrganisationId }, [cursor ?? ""], async (tx) => {
    const settings = await getSettings(tx)
    const { dir, cursor: cur } = parseDirCursor(cursor)
    const back = queryDescending(true, dir)
    // Explicit organisation filter (not RLS alone): it lets Postgres use the
    // (organisation_id, created_at DESC, id DESC) index instead of scanning/filtering every
    // tenant's rows through the RLS functions, and it scopes the page even where RLS is
    // bypassed (local PGlite superuser). Sequential queries only: pool max is 1 in production.
    const organisationId = getCurrentOrgId()
    const fetched = await tx
      .select({
        a: {
          organisationId: s.auditLogs.organisationId,
          id: s.auditLogs.id,
          userId: s.auditLogs.userId,
          userEmail: s.auditLogs.userEmail,
          action: s.auditLogs.action,
          entity: s.auditLogs.entity,
          entityId: s.auditLogs.entityId,
          // Cap the JSON in the database: a few huge details blobs (imports, cascades) must not
          // make the whole page wait on transferring/rendering them.
          details: sql<Record<string, unknown> | null>`case
            when ${s.auditLogs.details} is null or pg_column_size(${s.auditLogs.details}) <= ${AUDIT_DETAILS_MAX_BYTES}
              then ${s.auditLogs.details}
            else jsonb_build_object('note', 'Large change details are stored in the audit record and are not shown here.')
          end`,
          createdAt: s.auditLogs.createdAt,
        },
        ck: sql<string>`${s.auditLogs.createdAt}::text`,
      })
      .from(s.auditLogs)
      .where(
        and(
          organisationId ? eq(s.auditLogs.organisationId, organisationId) : undefined,
          keysetPredicate(s.auditLogs.createdAt, s.auditLogs.id, cur, dir, true, "timestamptz", "bigint"),
        ),
      )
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
