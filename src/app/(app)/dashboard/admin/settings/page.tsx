import { Suspense } from "react"
import type { Metadata } from "next"
import { desc } from "drizzle-orm"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { getDb } from "@/db"
import { formatLongDate, today as todayFn } from "@/lib/dates"
import * as s from "@/db/schema"
import { requirePage } from "@/lib/session"
import { getConfig, getSettings, inCurrentOrg } from "@/lib/settings"
import { SettingsNav } from "@/components/settings/settings-nav"
import { SettingsTabs } from "./settings-client"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export const metadata: Metadata = { title: "Settings" }

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await requirePage("settings:manage")
  const [cfg, settings, fx, mappings] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
    const db = getDb()
    return Promise.all([
      getConfig(db),
      getSettings(db),
      db.select().from(s.exchangeRates).where(inCurrentOrg(s.exchangeRates.organisationId)).orderBy(desc(s.exchangeRates.effectiveFrom)),
      db.select().from(s.importMappings).where(inCurrentOrg(s.importMappings.organisationId)).orderBy(desc(s.importMappings.updatedAt)),
    ])
  })
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="Settings"
        chips={
          <>
            <HeroChip label="Base currency" value={settings.baseCurrency} />
            <HeroChip label="Time zone" value={settings.timeZone} />
            <HeroChip label="Changes are recorded in the audit log" />
          </>
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Change stage names, the names your CRM uses, sources, service categories, non-conversion reasons, currencies and reporting rules.
      </p>
      <SettingsNav current="general" />
      <SettingsTabs
        stages={cfg.stageRows}
        stageAliases={cfg.stageAliasRows.map((a) => ({ id: a.id, alias: a.alias, stageId: a.stageId }))}
        sources={cfg.sourceRows}
        sourceAliases={cfg.sourceAliasRows.map((a) => ({ id: a.id, alias: a.alias, sourceId: a.sourceId }))}
        lookups={cfg.lookupRows}
        settings={settings}
        fx={fx.map((r) => ({ ...r, rate: Number(r.rate) }))}
        mappings={mappings.map((m) => ({
          id: m.id,
          dataType: m.dataType,
          name: m.name,
          columns: Object.keys(m.columnMap).length,
          updatedAt: m.updatedAt.toISOString(),
        }))}
      />
    </PageContainer>
  )
}
