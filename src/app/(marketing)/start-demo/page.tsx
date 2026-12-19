import type { Metadata } from "next"
import { connection } from "next/server"
import { AuthShell } from "@/components/auth/AuthShell"
import { DemoStartForm, DemoStartSide } from "@/components/auth/DemoStartForm"
import { isGoogleSignInConfigured } from "@/lib/auth"
import { demoSignupEnabled } from "@/lib/demo/model"

export const instant = false

export const metadata: Metadata = {
  title: "Get Started",
  description:
    "Start your free trial of Meptor MIS. Set up your organisation, add users, and explore recruitment and business development features.",
}

export default async function StartDemoPage() {
  // Read DEMO_SIGNUP at request time (not baked in at build), so DEMO_SIGNUP=off closes this form on redeploy/restart.
  await connection()
  // Sign-up switched off: show the disabled form with its contact/login notice. Redirecting to /contact
  // looped signed-in visitors (contact -> get-started -> contact); the form sends them to the dashboard.
  return (
    <AuthShell variant="demo" side={<DemoStartSide />}>
      <DemoStartForm signupEnabled={demoSignupEnabled()} googleEnabled={isGoogleSignInConfigured()} />
    </AuthShell>
  )
}
