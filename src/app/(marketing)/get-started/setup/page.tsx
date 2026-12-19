import { Suspense } from "react"
import { signUpPath } from "@/config/site"
import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { DemoSetupFlow } from "@/components/auth/DemoSetupFlow"
import { ensureOrganisationSeeded, ensureUserOrganisation, resolveActiveOrganisation, withActiveOrganisationContext } from "@/lib/organisation-context"
import { readModules } from "@/lib/modules/service"
import { readBranding } from "@/lib/branding/service"
import { onboardingStateFor } from "@/lib/onboarding/access"
import { LAST_STEP } from "@/lib/onboarding/model"
import { readCompany } from "@/lib/onboarding/service"
import { can } from "@/lib/permissions"
import { getCurrentUser } from "@/lib/session"

export const metadata: Metadata = {
  title: "Set up your workspace",
  description: "Configure your Meptor MIS organisation, add users, set up modules, and customise branding.",
}

/**
 * Second half of the Get Started sign-up: workspace set-up in the public site's look. Same rules as /dashboard/onboarding (which stays):
 * signed-out people go back to the sign-up, non-administrators go to the dashboard, and a finished setup shows its ready screen.
 */
export default function DemoSetupPage() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await getCurrentUser()
  if (!user) redirect(signUpPath)
  const active =
    (await resolveActiveOrganisation(user.id, user.activeOrganisationId)) ??
    (await ensureUserOrganisation(user).catch(() => null))
  if (!active) return <DemoSetupFlow data={null} />
  if (active.role === "owner" || active.role === "admin")
    await ensureOrganisationSeeded(user.id, active.organisationId).catch(() => {})
  const state = await onboardingStateFor(user)
  // A finished setup shows its "ready" screen (finishing re-renders this page, so a redirect here skipped that screen).
  const done = state.status === "completed"
  if (!can(user.role, "settings:manage")) redirect("/dashboard")
  const { company, branding, modules } = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => ({
    company: await readCompany(tx, active.organisationId, active.name),
    branding: await readBranding(tx, active.organisationId),
    modules: await readModules(tx, active.organisationId),
  }))
  return (
    <DemoSetupFlow
      key={active.organisationId}
      data={{
        organisationName: active.name,
        initialStep: done ? LAST_STEP + 1 : Math.min(state.step, LAST_STEP),
        company,
        branding,
        modules,
      }}
    />
  )
}
