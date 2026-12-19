import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { SettingsNav } from "@/components/settings/settings-nav"
import { countSeats, licenceEnforced } from "@/lib/licence/enforcement"
import { entitlementsOf } from "@/lib/licence/model"
import { readLicence, readLicenceEvents } from "@/lib/licence/service"
import { resolveActiveOrganisation, withActiveOrganisationContext } from "@/lib/organisation-context"
import { requirePage } from "@/lib/session"
import { LicenceManager, type LicenceView } from "./licence-manager"

export const metadata: Metadata = { title: "Licence" }

export default function LicencePage() {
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
  const { licence, events, members } = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
    const licence = await readLicence(tx, active.organisationId)
    const events = licence ? await readLicenceEvents(tx, active.organisationId) : []
    // The one seat count shared with enforcement and the setup Team step (src/lib/licence/enforcement.ts).
    const seats = await countSeats(tx, active.organisationId)
    return {
      licence,
      events,
      members: { active: seats.active, deactivated: seats.deactivated, invited: seats.invited },
    }
  })
  const view: LicenceView | null = licence
    ? {
        ref: licence.ref,
        customerName: licence.customerName,
        edition: licence.edition,
        status: licence.status,
        source: licence.source,
        activatedAt: licence.activatedAt?.toISOString() ?? null,
        expiresAt: licence.expiresAt?.toISOString() ?? null,
        features: entitlementsOf({ edition: licence.edition, features: licence.explicitFeatures, maxUsers: licence.explicitMaxUsers })
          .features,
        maxUsers: licence.maxUsers,
        revokedReason: licence.status === "revoked" ? licence.revokedReason : null,
      }
    : null
  return (
    <PageContainer>
      <PageHero
        eyebrow="Settings"
        title="Licence"
        chips={
          <>
            <HeroChip label="Active members" value={members.active.toLocaleString("en-IN")} />
            <HeroChip
              label={
                licence ? "One-time licence for your organisation" : licenceEnforced() ? "No licence yet" : "Unrestricted installation"
              }
            />
          </>
        }
      />
      <SettingsNav current="licence" />
      <LicenceManager
        licence={view}
        organisation={{ id: active.organisationId, name: active.name }}
        members={members}
        enforced={licenceEnforced()}
        supportEmail={process.env.LICENCE_SUPPORT_EMAIL?.trim() || null}
        events={events.map((e) => ({
          id: e.id,
          action: e.action,
          from: e.fromStatus,
          to: e.toStatus,
          actor: e.actorKind,
          at: e.createdAt.toISOString(),
        }))}
      />
    </PageContainer>
  )
}
