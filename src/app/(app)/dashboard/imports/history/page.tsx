import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { FileUpIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Button } from "@/components/ui/button"
import { showingLabel } from "@/lib/format"
import { formatDate, formatDateTime, formatLongDate, today as todayFn } from "@/lib/dates"
import { loadImportHistoryData } from "@/lib/page-data"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { HistoryTable } from "./history-table"

export const metadata: Metadata = { title: "Import history" }

export default function HistoryPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const query = await searchParams
  const user = await requirePage("reports:view")
  const { settings, rows, total, nextCursor, prevCursor } = await loadImportHistoryData(user.id, query.cursor, user.activeOrganisationId)
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="Import history"
        chips={
          <>
            <HeroChip label="Imports" value={total.toLocaleString("en-IN")} />
            {rows[0] && <HeroChip label="Last upload" value={formatDate(todayFn(settings.timeZone, rows[0].b.uploadedAt))} />}
          </>
        }
        action={
          can(user.role, "imports:manage") ? (
            <Button nativeButton={false} size="lg" render={<Link href="/dashboard/imports" />}>
              <FileUpIcon />
              Upload Excel
            </Button>
          ) : undefined
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Every uploaded file, when it was uploaded and by whom, and what it changed. Open an import to see its rows and problems.
      </p>
      <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
        <HistoryTable
          data={rows.map(({ b, by }) => ({
            id: b.id,
            dataType: b.dataType,
            filename: b.originalFilename,
            status: b.status,
            reportingDate: b.reportingDate,
            uploadedAt: b.uploadedAt.toISOString(),
            uploadedLabel: formatDateTime(b.uploadedAt, settings.timeZone),
            uploadedBy: by,
            total: b.totalRows,
            new: b.newRows,
            updated: b.updatedRows,
            duplicates: b.duplicateRows + b.reviewRows,
            rejected: b.rejectedRows,
            canUndo:
              can(user.role, "records:archive") &&
              b.status === "committed" &&
              ["candidate", "employer", "hr_service"].includes(b.dataType) &&
              !!b.committedAt &&
              Date.now() - b.committedAt.getTime() <= 30 * 24 * 60 * 60 * 1000,
          }))}
        />
      </div>
      <nav aria-label="Import history pages" className="flex items-center justify-between text-sm">
        <span>
          {showingLabel(rows.length, total, total === 1 ? "batch" : "batches")}
        </span>
        <div className="flex gap-3">
          {prevCursor && (
            <Link
              className="text-primary underline-offset-4 hover:underline"
              href={`/dashboard/imports/history?cursor=${encodeURIComponent(prevCursor)}`}
            >
              Previous
            </Link>
          )}
          {nextCursor && (
            <Link
              className="text-primary underline-offset-4 hover:underline"
              href={`/dashboard/imports/history?cursor=${encodeURIComponent(nextCursor)}`}
            >
              Next
            </Link>
          )}
        </div>
      </nav>
    </PageContainer>
  )
}
