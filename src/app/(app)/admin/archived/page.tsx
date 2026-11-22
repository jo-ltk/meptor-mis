import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { requirePage } from "@/lib/session"
import { listArchivedLeads } from "../../leads-actions"
import { ArchivedTable } from "./archived-table"

export const metadata: Metadata = { title: "Archived records" }

export default function ArchivedPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={1} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  await requirePage("records:archive")
  const result = await listArchivedLeads()
  const rows = result.ok ? result.data.map((r) => ({ ...r, archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null })) : []
  return (
    <PageContainer>
      <PageHero
        eyebrow="Administration"
        title="Archived records"
        chips={<HeroChip label="Archived" value={rows.length.toLocaleString("en-IN")} />}
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Archived candidate, employer and HR-service records are hidden from every list, report and export. Their stage history and audit trail are kept. Restoring a record puts it back exactly as it was.
      </p>
      {result.ok ? <ArchivedTable data={rows} /> : <p className="text-destructive">{result.error}</p>}
    </PageContainer>
  )
}
