import { Suspense } from "react"
import type { Metadata } from "next"
import { desc, eq } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import * as s from "@/db/schema"
import { together } from "@/db/together"
import { requirePage } from "@/lib/session"
import { getConfig, getSettings, inCurrentOrg } from "@/lib/settings"
import { SettingsNav } from "@/components/settings/settings-nav"
import { SettingsTabs } from "./settings-client"
import { DangerZone } from "./danger-zone"
import { organisationPageData, resolveActiveOrganisationForRender } from "@/lib/organisation-context"
import { canOrg } from "@/lib/organisation-permissions"
import { isDeploymentKillSwitch } from "@/lib/assistant/gate"
import { openRouterConfig } from "@/lib/assistant/openrouter"
import { readCompany } from "@/lib/onboarding/service"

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
  // The AI assistant switch is owner/admin only (org:settings:manage); anyone else never sees the tab.
  const active = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
  const canManageAi = !!active && canOrg(active.role, "org:settings:manage")
  // Sequential inside the tx (pool max 1): parallel getDb() bursts crashed Settings intermittently.
  const [cfg, settings, fx, mappings, aiRow, profile] = await organisationPageData("settings", user, [String(canManageAi)], async (tx) => {
    const cfg = await getConfig(tx)
    const settings = await getSettings(tx)
    const [fx, mappings] = await together(
      tx,
      tx.select().from(s.exchangeRates).where(inCurrentOrg(s.exchangeRates.organisationId)).orderBy(desc(s.exchangeRates.effectiveFrom)),
      tx.select().from(s.importMappings).where(inCurrentOrg(s.importMappings.organisationId)).orderBy(desc(s.importMappings.updatedAt)),
    )
    const aiRow = canManageAi && active
      ? (await tx.select({ aiEnabled: s.organisationSettings.aiEnabled }).from(s.organisationSettings)
          .where(eq(s.organisationSettings.organisationId, active.organisationId)).limit(1))[0] ?? null
      : null
    const profile = active ? await readCompany(tx, active.organisationId, active.name) : null
    return [cfg, settings, fx, mappings, aiRow, profile] as const
  })
  return (
    <PageContainer>
      <PageHero title="Settings" subtitle="Pick a group, then open the part you want to change." />
      <SettingsNav current="general" />
      <SettingsTabs
        profile={profile ? { ...profile, canEdit: canManageAi } : null}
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
        aiAssistant={
          canManageAi
            ? {
                enabled: aiRow?.aiEnabled === true,
                openRouterConfigured: !!openRouterConfig(),
                deploymentOff: isDeploymentKillSwitch(serverEnv.AI_ASSISTANT_ENABLED),
              }
            : null
        }
      />
      {active && canOrg(active.role, "org:settings:manage") && <DangerZone />}
    </PageContainer>
  )
}
