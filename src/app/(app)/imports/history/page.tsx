import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { desc, eq } from "drizzle-orm"
import { FileUpIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Button } from "@/components/ui/button"
import { withUserContext } from "@/db/rls"
import { formatDate, formatLongDate, today as todayFn } from "@/lib/dates"
import { getSettings } from "@/lib/settings"
import * as s from "@/db/schema"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { HistoryTable } from "./history-table"

export const metadata: Metadata = { title: "Import history" }

export default function HistoryPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={1} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await requirePage("reports:view")
  const settings = await getSettings()
  const rows = await withUserContext(user.id, (tx) =>
    tx
      .select({ b: s.importBatches, by: s.user.name })
      .from(s.importBatches)
      .leftJoin(s.user, eq(s.user.id, s.importBatches.uploadedBy))
      .orderBy(desc(s.importBatches.uploadedAt))
      .limit(1000)
  )
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="Import history"
        chips={
          <>
            <HeroChip label="Imports" value={rows.length.toLocaleString("en-IN")} />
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
    </PageContainer>
  )
}
