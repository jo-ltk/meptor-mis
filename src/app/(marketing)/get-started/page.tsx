import type { Metadata } from "next"
import { AuthShell } from "@/components/auth/AuthShell"
import { DemoScreen } from "@/components/auth/DemoScreen"
import { DemoStartForm, DemoStartSide } from "@/components/auth/DemoStartForm"
import { siteConfig } from "@/config/site"
import { isGoogleSignInConfigured } from "@/lib/auth"
import { demoSignupEnabled } from "@/lib/demo/model"

export const metadata: Metadata = {
  title: "Get Started",
  description:
    "Start a 14-day demo workspace of Meptor MIS (up to 3 users), or sign in if your administrator invited you. Full use is a one-time self-hosted licence.",
}

export default function GetStartedPage() {
  // Lead forms hidden (siteConfig.leadForms): Get Started is the self-serve sign-up. On: the licence-request form, as before.
  if (siteConfig.leadForms) return <DemoScreen initialIntent="buy" />
  return (
    <AuthShell variant="demo" side={<DemoStartSide />}>
      <DemoStartForm signupEnabled={demoSignupEnabled()} googleEnabled={isGoogleSignInConfigured()} />
    </AuthShell>
  )
}
