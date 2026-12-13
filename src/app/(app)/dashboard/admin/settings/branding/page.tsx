import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { SettingsNav } from "@/components/settings/settings-nav"
import { getActiveBranding } from "@/lib/branding/current"
import { requirePage } from "@/lib/session"
import { BrandingEditor } from "./branding-editor"

export const metadata: Metadata = { title: "Branding & appearance" }

export default function BrandingPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  await requirePage("settings:manage")
  const active = await getActiveBranding()
  if (!active) return null
  return (
    <PageContainer>
      <PageHero eyebrow="Settings" title="Branding & appearance" chips={<HeroChip label="Applies to your organisation only" />} />
      <SettingsNav current="branding" />
      <BrandingEditor saved={active.branding} organisationName={active.organisationName} />
    </PageContainer>
  )
}
