import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { SettingsNav } from "@/components/settings/settings-nav"
import { resolveActiveOrganisation, withActiveOrganisationContext } from "@/lib/organisation-context"
import { readModules } from "@/lib/modules/service"
import { requirePage } from "@/lib/session"
import { ModulesManager } from "./modules-manager"

export const metadata: Metadata = { title: "Modules" }

export default function ModulesPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await requirePage("settings:manage")
  const active = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
  if (!active) return null
  const saved = await withActiveOrganisationContext(user.id, user.activeOrganisationId, (tx) => readModules(tx, active.organisationId))
  return (
    <PageContainer>
      <PageHero eyebrow="Settings" title="Modules" chips={<HeroChip label="Applies to your organisation only" />} />
      <SettingsNav current="modules" />
      <ModulesManager saved={saved} organisationName={active.name} />
    </PageContainer>
  )
}
