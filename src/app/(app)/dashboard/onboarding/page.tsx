import { Suspense } from "react"
import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { BrandedLoader } from "@/components/branding/branded-loader"
import { resolveActiveOrganisation, withActiveOrganisationContext } from "@/lib/organisation-context"
import { readModules } from "@/lib/modules/service"
import { readBranding } from "@/lib/branding/service"
import { onboardingStateFor } from "@/lib/onboarding/access"
import { LAST_STEP } from "@/lib/onboarding/model"
import { readCompany } from "@/lib/onboarding/service"
import { isDemoAccount } from "@/lib/demo/service"
import { can } from "@/lib/permissions"
import { getCurrentUser } from "@/lib/session"
import { OnboardingForm } from "./onboarding-form"
import { OnboardingWizard } from "./onboarding-wizard"

export const metadata: Metadata = { title: "Set up your workspace" }

/**
 * Two cases. A signed-in user with no organisation creates one. A user whose organisation is still being set up continues the
 * guided setup where they left off (administrators only). Everyone else, and every organisation whose setup is complete or
 * predates onboarding, is sent to the dashboard, so the redirect from the app pages to here can never loop.
 */
export default function OnboardingPage() {
  return (
    <Suspense fallback={<BrandedLoader message="Loading your organisation…" />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await getCurrentUser()
  if (!user) redirect("/login?next=/dashboard/onboarding")
  const active = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
  if (!active) {
    const demo = await isDemoAccount(user.id)
    return (
      <div className="space-y-4">
        <OnboardingForm />
        {demo && (
          <p className="mx-auto max-w-lg px-4 text-center text-caption text-muted-foreground">
            This workspace is on a trial: it is kept apart from every other company, limited to 3 people and 14 days, until your licence is
            activated.
          </p>
        )}
        <p className="mx-auto max-w-lg px-4 text-center text-caption text-muted-foreground">
          Were you invited to an existing organisation? Open the invitation link from your email instead; it adds you to that organisation.
        </p>
      </div>
    )
  }
  const state = await onboardingStateFor(user)
  if (state.status === "completed") redirect("/dashboard")
  if (!can(user.role, "settings:manage")) {
    return (
      <div className="mx-auto max-w-lg p-6 text-center" role="status">
        <h1 className="text-section-title">{active.name} is being set up</h1>
        <p className="mt-2 text-body-sm text-muted-foreground">
          An administrator is finishing the workspace setup. Please check back soon.
        </p>
      </div>
    )
  }
  const { company, branding, modules } = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => ({
    company: await readCompany(tx, active.organisationId, active.name),
    branding: await readBranding(tx, active.organisationId),
    modules: await readModules(tx, active.organisationId),
  }))
  return (
    <OnboardingWizard
      organisationName={active.name}
      initialStep={Math.min(state.step, LAST_STEP)}
      company={company}
      branding={branding}
      modules={modules}
    />
  )
}
