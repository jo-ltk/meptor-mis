import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { FileUpIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Button } from "@/components/ui/button"
import { formatDate, formatLongDate, today as todayFn } from "@/lib/dates"
import { IMPORT_HISTORY_PAGE_SIZE, loadImportHistoryData } from "@/lib/page-data"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { HistoryTable } from "./history-table"

export const metadata: Metadata = { title: "Import history" }

export default function HistoryPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const query = await searchParams
  const page = Math.max(1, Math.min(1_000_000, Number.parseInt(query.page ?? "1", 10) || 1))
  const user = await requirePage("reports:view")
  const { settings, rows, total } = await loadImportHistoryData(user.id, page)
  const pages = Math.max(1, Math.ceil(total / IMPORT_HISTORY_PAGE_SIZE))
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="Import history"
        chips={
          <>
            <HeroChip label="Imports" value={total.toLocaleString("en-IN")} />
            {rows[0] && <HeroChip label="Last upload" value={formatDate(rows[0].b.uploadedAt.toISOString().slice(0, 10))} />}
          </>
        }
        action={
          can(user.role, "imports:manage") ? (
            <Button nativeButton={false} size="lg" render={<Link href="/imports" />}>
              <FileUpIcon />
              Upload Excel
            </Button>
          ) : undefined
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">Every uploaded file, when it was uploaded and by whom, and what it changed. Open an import to see its rows and problems.</p>
      <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
          <HistoryTable
            data={rows.map(({ b, by }) => ({
              id: b.id,
              dataType: b.dataType,
              filename: b.originalFilename,
              status: b.status,
              reportingDate: b.reportingDate,
              uploadedAt: b.uploadedAt.toISOString(),
              uploadedBy: by,
              total: b.totalRows,
              new: b.newRows,
              updated: b.updatedRows,
              duplicates: b.duplicateRows + b.reviewRows,
              rejected: b.rejectedRows,
            }))}
          />
      </div>
      <nav aria-label="Import history pages" className="flex items-center justify-between text-sm">
        <span>Page {page} of {pages} · {total.toLocaleString("en-IN")} batches</span>
        <div className="flex gap-3">
          {page > 1 && <Link className="text-primary underline-offset-4 hover:underline" href={`/imports/history?page=${page - 1}`}>Previous</Link>}
          {page < pages && <Link className="text-primary underline-offset-4 hover:underline" href={`/imports/history?page=${page + 1}`}>Next</Link>}
        </div>
      </nav>
    </PageContainer>
  )
}
