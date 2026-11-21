import { Suspense } from "react"
import type { Metadata } from "next"
import { desc } from "drizzle-orm"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { getDb } from "@/db"
import { formatLongDate, today as todayFn } from "@/lib/dates"
import { getSettings } from "@/lib/settings"
import * as s from "@/db/schema"
import { requirePage } from "@/lib/session"
import { AuditTable } from "./audit-table"
import { withUserContext } from "@/db/rls"

export const metadata: Metadata = { title: "Audit logs" }

export default function AuditPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={1} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await requirePage("audit:view")
  const [settings, rows] = await withUserContext(user.id, () => Promise.all([
    getSettings(), getDb().select().from(s.auditLogs).orderBy(desc(s.auditLogs.createdAt)).limit(2000),
  ]))
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="Audit logs"
        chips={
          <>
            <HeroChip label="Entries shown" value={rows.length.toLocaleString("en-IN")} />
            <HeroChip label="Limit" value="Latest 2,000" />
          </>
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">Who imported, exported or changed what, and when. The latest 2,000 entries are shown.</p>
      <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
          <AuditTable
            data={rows.map((r) => ({
              id: r.id,
              at: r.createdAt.toISOString(),
              user: r.userEmail,
              action: r.action,
              entity: r.entity ? `${r.entity}${r.entityId ? ` ${r.entityId.slice(0, 8)}` : ""}` : null,
              details: r.details ? JSON.stringify(r.details).slice(0, 400) : "",
            }))}
          />
      </div>
    </PageContainer>
  )
}
