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
      <PageHero
        eyebrow="Account"
        title="Security"
        subtitle="Manage sign-in methods, authenticator-based multi-factor authentication and recovery codes."
      />
      <div className="grid max-w-2xl gap-4">
        {required && (
          <Alert>
            <AlertTitle>Two-step verification is required for your role</AlertTitle>
            <AlertDescription>
              Organisation owners and administrators must enable an authenticator app before using the dashboard. Set it up below and save
              the recovery codes somewhere safe — each one works once if you lose your phone. If you normally sign in with Google, note that
              afterwards you will sign in with your email, password and authenticator code instead. You can sign out from the account menu
              at any time and finish this later.
            </AlertDescription>
          </Alert>
        )}
        {challengeEnabled ? (
          <AccountSecurity enabled={user.twoFactorEnabled} required={required} hasPassword={hasPassword} />
        ) : (
          <Alert>
            <AlertTitle>Two-step verification is turned off</AlertTitle>
            <AlertDescription>
              Sign-in does not ask for an authenticator code right now, including for accounts that set one up earlier. Your existing
              setup is kept and will work again if two-step verification is switched back on.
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
