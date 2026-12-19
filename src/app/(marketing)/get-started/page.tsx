import type { Metadata } from "next"
import { connection } from "next/server"
import Link from "next/link"
import { AuthShell } from "@/components/auth/AuthShell"
import { DemoScreen } from "@/components/auth/DemoScreen"
import { DemoStartForm, DemoStartSide } from "@/components/auth/DemoStartForm"
import { siteConfig } from "@/config/site"
import { isGoogleSignInConfigured } from "@/lib/auth"
import { demoSignupEnabled } from "@/lib/demo/model"

export const instant = false

export const metadata: Metadata = {
  title: "Get Started",
  description:
    "Get started with Meptor MIS: request a demo or a licence for your company. Accounts are created by invitation from your workspace administrator.",
}

/** Why there is no sign-up form: accounts come by invitation, so the request form is the way in. */
const invitationNotice = (
  <>
    Self-service sign-up is closed: Meptor accounts are created by invitation. Tell us about your company and we will set up your workspace.
    Already invited? <Link href={siteConfig.routes.login}>Login</Link> with the email your administrator used.
  </>
)

export default async function GetStartedPage() {
  // Read DEMO_SIGNUP at request time (not baked in at build), so DEMO_SIGNUP=off closes sign-up on redeploy/restart.
  await connection()
  // Lead forms hidden (siteConfig.leadForms): Get Started is the self-serve sign-up. On: the licence-request form, as before.
  if (siteConfig.leadForms) return <DemoScreen initialIntent="buy" />
  // Sign-up switched off: a disabled sign-up form was a dead end (it only pointed at /contact). Show the working demo/licence
  // request form instead, with the invitation notice. Signed-in visitors are still sent to the dashboard by DemoScreen.
  if (!demoSignupEnabled()) return <DemoScreen initialIntent="demo" notice={invitationNotice} />
  return (
    <AuthShell variant="demo" side={<DemoStartSide />}>
      <DemoStartForm signupEnabled googleEnabled={isGoogleSignInConfigured()} />
    </AuthShell>
  )
}
