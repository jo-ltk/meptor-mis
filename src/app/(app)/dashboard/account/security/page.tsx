import { Suspense } from "react"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { getAuth, isGoogleSignInConfigured } from "@/lib/auth"
import { getCurrentUser } from "@/lib/session"
import { twoFactorLoginChallengeEnabled } from "@/lib/two-factor-enrolment"
import { hasPasswordCredential, twoFactorEnrolmentRequired } from "@/lib/two-factor-enrolment-server"
import { AccountSecurity, ChangePassword } from "./security-client"
import { GoogleConnection } from "./google-connection"

export const metadata = { title: "Account security" }
export const instant = false

/** The signed-in user's connected Google account (its Better Auth account id), or null. Asked only when Google is configured. */
async function googleAccountId(): Promise<string | null> {
  const accounts = await getAuth()
    .api.listUserAccounts({ headers: await headers() })
    .catch(() => [])
  return accounts.find((a) => a.providerId === "google")?.id ?? null
}

export default async function AccountSecurityPage() {
  const user = await getCurrentUser()
  if (!user) redirect("/login")
  const google = isGoogleSignInConfigured() && !user.impersonatedBy
  // Organisation owners/admins are redirected here from every dashboard page until two-step
  // verification is on (src/lib/two-factor-enrolment.ts). This page, sign-out and the auth
  // endpoints stay reachable so enrolment can always be completed or abandoned safely.
  const challengeEnabled = twoFactorLoginChallengeEnabled()
  const required = await twoFactorEnrolmentRequired(user)
  const hasPassword = user.twoFactorEnabled || user.impersonatedBy ? true : await hasPasswordCredential(user.id).catch(() => true)
  return (
    <PageContainer>
      <PageHero title="Account security" subtitle="Keep your account safe." />
      <div className="grid max-w-2xl gap-4">
        {required && (
          <Alert>
            <AlertTitle>Please set up two-step sign-in</AlertTitle>
            <AlertDescription>
              Owners and administrators must set this up before they can open the dashboard. If you sign in with Google today, you will use
              your email, password and a code instead. You can also sign out and finish this later.
            </AlertDescription>
          </Alert>
        )}
        {challengeEnabled ? (
          <AccountSecurity enabled={user.twoFactorEnabled} required={required} hasPassword={hasPassword} />
        ) : (
          <Alert>
            <AlertTitle>Two-step sign-in is turned off</AlertTitle>
            <AlertDescription>
              Nobody is asked for a code right now. If you set it up before, it is kept and works again when this is switched back on.
            </AlertDescription>
          </Alert>
        )}
        {hasPassword && !user.impersonatedBy && <ChangePassword />}
        {google && (
          <Suspense fallback={null}>
            <GoogleConnection accountId={await googleAccountId()} twoFactorEnabled={challengeEnabled && user.twoFactorEnabled} />
          </Suspense>
        )}
      </div>
    </PageContainer>
  )
}
