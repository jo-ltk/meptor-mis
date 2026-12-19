import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { AuthShell } from "@/components/auth/AuthShell"
import { DemoStartForm, DemoStartSide } from "@/components/auth/DemoStartForm"
import { isGoogleSignInConfigured } from "@/lib/auth"
import { demoSignupEnabled } from "@/lib/demo/model"

export const metadata: Metadata = {
  title: "Get Started",
  description:
    "Start your free trial of Meptor MIS. Set up your organisation, add users, and explore recruitment and business development features.",
}

export default function StartDemoPage() {
  // Sign-up switched off: a disabled form is a dead end, so send people to the working contact/demo route instead.
  if (!demoSignupEnabled()) redirect("/contact")
  return (
    <AuthShell variant="demo" side={<DemoStartSide />}>
      <DemoStartForm signupEnabled={demoSignupEnabled()} googleEnabled={isGoogleSignInConfigured()} />
    </AuthShell>
  )
}
