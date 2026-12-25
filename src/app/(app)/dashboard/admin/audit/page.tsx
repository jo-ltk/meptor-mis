import { Suspense } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { requirePage } from "@/lib/session"
import { AuditTable } from "./audit-table"
import { loadAuditPageData } from "@/lib/page-data"
import { auditActionLabel, auditDetailLines, auditEntityLabel, auditNameFromDetails, auditTimestampLabel } from "@/lib/audit-format"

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
  const { settings, rows, names, nextCursor, prevCursor } = await loadAuditPageData(user.id, cursor, user.activeOrganisationId)
  return (
    <PageContainer>
      <PageHero
        title="Audit logs"
        subtitle="Who changed what, and when. Newest first."
      />
      <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
        <AuditTable
          data={rows.map((r) => ({
            id: r.id,
            at: r.createdAt.toISOString(),
            atLabel: auditTimestampLabel(r.createdAt, settings.timeZone),
            user: r.userEmail,
            action: auditActionLabel(r.action),
            actionCode: r.action,
            entity: auditEntityLabel(r.entity),
            record: r.entityId
              ? (names[r.entityId] ?? auditNameFromDetails(r.details) ?? `#${r.entityId.slice(0, 8)}`)
              : auditNameFromDetails(r.details),
            recordId: r.entityId,
            lines: auditDetailLines(r.details, names, settings.timeZone),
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
