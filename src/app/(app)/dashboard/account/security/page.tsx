import { Suspense } from "react"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getAuth, isGoogleSignInConfigured } from "@/lib/auth"
import { getCurrentUser } from "@/lib/session"
import { AccountSecurity } from "./security-client"
import { GoogleConnection } from "./google-connection"
export const metadata={title:"Account security"}
export const instant = false

/** The signed-in user's connected Google account (its Better Auth account id), or null. Asked only when Google is configured. */
async function googleAccountId(): Promise<string | null> {
  const accounts = await getAuth().api.listUserAccounts({ headers: await headers() }).catch(() => [])
  return accounts.find((a) => a.providerId === "google")?.id ?? null
}

export default async function AccountSecurityPage(){
  const user=await getCurrentUser()
  if(!user)redirect("/login")
  const google = isGoogleSignInConfigured() && !user.impersonatedBy
  return <PageContainer><PageHero eyebrow="Account" title="Security" subtitle="Manage sign-in methods, authenticator-based multi-factor authentication and recovery codes."/>
    <div className="grid max-w-2xl gap-4">
      <AccountSecurity enabled={user.twoFactorEnabled}/>
      {google && <Suspense fallback={null}><GoogleConnection accountId={await googleAccountId()} twoFactorEnabled={user.twoFactorEnabled}/></Suspense>}
    </div>
  </PageContainer>
}
