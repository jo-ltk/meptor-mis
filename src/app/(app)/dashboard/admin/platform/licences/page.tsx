import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { PlatformDenied } from "@/components/platform-denied"
import { getDb } from "@/db"
import { listPlatformLicences } from "@/lib/licence/service"
import { isPlatformAdmin, listPlatformOrganisations, requirePlatformAdmin, runPlatformQuery } from "@/lib/platform-admin"
import { getCurrentUser } from "@/lib/session"
import { LicencesAdmin, type PlatformLicenceView } from "./licences-admin"

export const metadata: Metadata = { title: "Licences" }

export default function PlatformLicencesPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  if (!isPlatformAdmin(await getCurrentUser())) return <PlatformDenied />
  const admin = await requirePlatformAdmin()
  const [orgs, licences] = await Promise.all([
    listPlatformOrganisations(admin.id),
    listPlatformLicences(getDb(), (q) => runPlatformQuery(admin.id, q)),
  ])
  const rows: PlatformLicenceView[] = await Promise.all(
    licences.map(async (l) => ({
      organisationId: l.organisationId,
      organisationName: l.organisationName,
      ref: l.ref,
      customerName: l.customerName,
      edition: l.edition,
      status: l.status,
      source: l.source,
      expiresAt: l.expiresAt?.toISOString() ?? null,
      explicitFeatures: l.explicitFeatures,
      explicitMaxUsers: l.explicitMaxUsers,
    })),
  )
  const licensed = new Set(rows.map((r) => r.organisationId))
  return (
    <PageContainer>
      <PageHero eyebrow="Platform" title="Licences" chips={<HeroChip label="Platform administrators only" />} />
      <LicencesAdmin rows={rows} unlicensed={orgs.filter((o) => !licensed.has(o.id)).map((o) => ({ id: o.id, name: o.name }))} />
    </PageContainer>
  )
}
