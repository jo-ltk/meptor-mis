import { Suspense } from "react"
import type { Metadata } from "next"
import { serverEnv } from "@/config/server"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { SettingsNav } from "@/components/settings/settings-nav"
import { countSeats, licenceAccessFor } from "@/lib/licence/enforcement"
import { readPlan } from "@/lib/billing/plan-payments"
import { razorpayKeys } from "@/lib/billing/razorpay-keys"
import { formatDate } from "@/lib/dates"
import { trialMessage } from "@/lib/demo/model"
import { entitlementsOf, isPlanLicence } from "@/lib/licence/model"
import { readLicence, readLicenceEvents } from "@/lib/licence/service"
import { organisationPageData, resolveActiveOrganisationForRender } from "@/lib/organisation-context"
import { requirePage } from "@/lib/session"
import { LicenceManager, type LicenceView } from "./licence-manager"
import { PlanPanel, type PlanView } from "./plan-panel"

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
  const active = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
  if (!active) return null
  const { licence, events, members, plan } = await organisationPageData("licence", user, [], async (tx) => {
    const licence = await readLicence(tx, active.organisationId)
    const events = licence ? await readLicenceEvents(tx, active.organisationId) : []
    // The one seat count shared with enforcement and the setup Team step (src/lib/licence/enforcement.ts).
    const plan = razorpayKeys() ? await readPlan(tx, active.organisationId, licence) : null
    const seats = await countSeats(tx, active.organisationId)
    return {
      licence,
      events,
      plan,
      members: { active: seats.active, deactivated: seats.deactivated, invited: seats.invited },
    }
  })
  // The same answer the banner and every save use: a trial is always limited, whatever the installation does for customers.
  const access = await licenceAccessFor(user)
  const trial = access.demo ? { ends: access.expiresAt && formatDate(access.expiresAt), ended: !access.writable } : null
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
  const planView: PlanView | null = plan && {
    state: plan.state,
    planCode: plan.current?.planCode ?? null,
    planName: plan.current?.planName ?? null,
    paidUntil: plan.current?.periodEnd?.toISOString() ?? null,
    worksUntil: licence?.expiresAt?.toISOString() ?? null,
    payments: plan.payments.map((r) => ({
      id: r.id,
      planName: r.planName,
      amountInr: r.amountMinor / 100,
      status: r.status,
      refunded: r.refundedMinor > 0,
      failure: r.failureReason,
      method: r.method,
      at: (r.paidAt ?? r.createdAt).toISOString(),
    })),
  }
  return (
    <PageContainer>
      <PageHero
        title="Licence"
        chips={
          <>
            <HeroChip label="Active members" value={members.active.toLocaleString("en-IN")} />
            <HeroChip
              label={
                trial
                  ? trial.ended
                    ? "Trial ended"
                    : trial.ends
                      ? `Trial until ${trial.ends}`
                      : "Trial"
                  : licence
                    ? licence.expiresAt
                      ? `Licence until ${formatDate(licence.expiresAt)}`
                      : "One-time licence for your organisation"
                    : access.enforced
                      ? "No licence yet"
                      : "Unrestricted installation"
              }
            />
          </>
        }
      />
      <SettingsNav current="licence" />
      <div className="max-w-4xl space-y-4">
        <PlanPanel view={planView} payer={{ name: user.name, email: user.email }} />
      </div>
      <LicenceManager
        paidPlan={!!licence && isPlanLicence(licence)}
        licence={view}
        organisation={{ id: active.organisationId, name: active.name }}
        members={members}
        enforced={access.enforced}
        trial={trial && trialMessage({ writable: access.writable, ends: trial.ends })}
        supportEmail={serverEnv.LICENCE_SUPPORT_EMAIL?.trim() || null}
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
