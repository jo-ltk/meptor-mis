import { Suspense } from "react"
import { redirect } from "next/navigation"
import { PageSkeleton } from "@/components/page-skeleton"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import { getCurrentUser } from "@/lib/session"
import { OnboardingForm } from "./onboarding-form"

/**
 * Landing page for a signed-in user who belongs to no organisation. Users who already have one are sent to the dashboard
 * (so the redirect from the app pages to here can never loop), and signed-out visitors to the sign-in page.
 */
export default function OnboardingPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={1} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await getCurrentUser()
  if (!user) redirect("/login?next=/onboarding")
  if (await resolveActiveOrganisation(user.id, user.activeOrganisationId)) redirect("/dashboard")
  return (
    <div className="space-y-4">
      <OnboardingForm />
      <p className="mx-auto max-w-lg px-4 text-center text-caption text-muted-foreground">
        Were you invited to an existing organisation? Open the invitation link from your email instead; it adds you to that organisation.
      </p>
    </div>
  )
}
