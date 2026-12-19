import { Suspense } from "react"
import Link from "next/link"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { formatLongDate, today as todayFn } from "@/lib/dates"
import { requirePage } from "@/lib/session"
import { AuditTable } from "./audit-table"
import { loadAuditPageData, AUDIT_PAGE_SIZE } from "@/lib/page-data"
import { auditActionLabel, auditDetailLines, auditEntityLabel, auditNameFromDetails } from "@/lib/audit-format"

export const metadata: Metadata = { title: "Audit logs" }

export default function AuditPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const user = await requirePage("audit:view")
  const { cursor } = await searchParams
  const { settings, rows, names, nextCursor, prevCursor } = await loadAuditPageData(user.id, cursor)
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="Audit logs"
        chips={
          <>
            <HeroChip label="Entries shown" value={rows.length.toLocaleString("en-IN")} />
            <HeroChip label="Entries per page" value={AUDIT_PAGE_SIZE.toLocaleString("en-IN")} />
          </>
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Who imported, exported or changed what, and when. Newest first, a page at a time. Changes show the old value and the new one; hover a record to see its full ID.
      </p>
      <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
        <AuditTable
          data={rows.map((r) => ({
            id: r.id,
            at: r.createdAt.toISOString(),
            atLabel: r.createdAt.toLocaleString("en-IN", {
              timeZone: settings.timeZone,
              day: "2-digit",
              month: "short",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
            user: r.userEmail,
            action: auditActionLabel(r.action),
            actionCode: r.action,
            entity: auditEntityLabel(r.entity),
            record: r.entityId
              ? (names[r.entityId] ?? auditNameFromDetails(r.details) ?? `#${r.entityId.slice(0, 8)}`)
              : auditNameFromDetails(r.details),
            recordId: r.entityId,
            lines: auditDetailLines(r.details, names),
          }))}
        />
      </div>
      <nav aria-label="Audit log pages" className="flex items-center justify-end gap-3 text-sm">
        {prevCursor && (
          <Link
            className="text-primary underline-offset-4 hover:underline"
            href={`/dashboard/admin/audit?cursor=${encodeURIComponent(prevCursor)}`}
          >
            Previous
          </Link>
        )}
        {nextCursor && (
          <Link
            className="text-primary underline-offset-4 hover:underline"
            href={`/dashboard/admin/audit?cursor=${encodeURIComponent(nextCursor)}`}
          >
            Next
          </Link>
        )}
      </nav>
    </PageContainer>
  )
}
