import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { friendlyError } from "@/lib/api"
import { listArchivedBdRecords } from "@/lib/business-development/service"
import { ModuleDisabledError, requirePage } from "@/lib/session"
import { listArchivedLeads } from "../../leads-actions"
import { ArchivedShell } from "./archived-shell"

export const metadata: Metadata = { title: "Archived records" }

export default function ArchivedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

/** Business Development archive list; null when the BD module is switched off for this organisation. */
async function loadBdArchived(cursor: string | undefined) {
  try {
    return { ok: true as const, data: await listArchivedBdRecords(cursor) }
  } catch (e) {
    if (e instanceof ModuleDisabledError) return null
    return { ok: false as const, error: friendlyError(e) }
  }
}

async function Content({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePage("records:archive")
  const sp = await searchParams
  const tab = sp.tab === "business" ? "business" : "recruitment"
  // Only the open tab's list is read (one query set per view, not both).
  const bdResult = tab === "business" ? await loadBdArchived(typeof sp.bdCursor === "string" ? sp.bdCursor : undefined) : undefined
  const showBusiness = tab === "business" ? bdResult !== null : true
  const tabs = (
    <LinkTabs
      label="Archived record type"
      value={tab}
      items={[
        { value: "recruitment", label: "Recruitment", href: "/dashboard/admin/archived" },
        ...(showBusiness ? [{ value: "business", label: "Business development", href: "/dashboard/admin/archived?tab=business" }] : []),
      ]}
    />
  )
  if (tab === "business") {
    const bdRows = bdResult?.ok ? bdResult.data.rows : []
    const intro = (
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Archived companies, enquiries, quotations, work orders, invoices and payments are hidden from every list, total and report. Their
        history and audit trail are kept. Restoring a record brings it back with its archived chain; Delete removes an archived record and
        its archived chain permanently (admin only, confirmed, and recorded in the audit log).
      </p>
    )
    if (bdResult?.ok && bdResult.data.schemaReady)
      return (
        <PageContainer>
          <ArchivedShell
            variant="business"
            data={bdRows}
            tabs={tabs}
            intro={intro}
            pager={{ total: bdResult.data.total, prevCursor: bdResult.data.prevCursor, nextCursor: bdResult.data.nextCursor, params: sp, cursorParam: "bdCursor" }}
          />
        </PageContainer>
      )
    return (
      <PageContainer>
        <PageHero
          eyebrow="Administration"
          title="Archived records"
          chips={<HeroChip label="Archived records" value="—" />}
        />
        {tabs}
        {intro}
        {!bdResult ? (
          <p className="text-muted-foreground">Business development is switched off for this organisation.</p>
        ) : !bdResult.ok ? (
          <p className="text-destructive">{bdResult.error}</p>
        ) : (
          <p className="text-muted-foreground">
            Archiving business development records is not available yet: a database update (migration 0056) is still pending.
          </p>
        )}
      </PageContainer>
    )
  }
  const result = await listArchivedLeads(typeof sp.cursor === "string" ? sp.cursor : undefined)
  const rows = result.ok ? result.data.rows.map((r) => ({ ...r, archivedAt: r.archivedAt ? r.archivedAt.toISOString() : null })) : []
  const intro = (
    <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
      Archived candidate, employer and HR-service records are hidden from every list, report and export. Their stage history and audit trail
      are kept. Restoring a record puts it back exactly as it was.
    </p>
  )
  if (!result.ok)
    return (
      <PageContainer>
        <PageHero eyebrow="Administration" title="Archived records" chips={<HeroChip label="Archived records" value="—" />} />
        {tabs}
        {intro}
        <p className="text-destructive">{result.error}</p>
      </PageContainer>
    )
  return (
    <PageContainer>
      <ArchivedShell
        variant="recruitment"
        data={rows}
        tabs={tabs}
        intro={intro}
        pager={{ total: result.data.total, prevCursor: result.data.prevCursor, nextCursor: result.data.nextCursor, params: sp }}
      />
    </PageContainer>
  )
}
