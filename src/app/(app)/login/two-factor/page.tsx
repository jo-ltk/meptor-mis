import { redirect } from "next/navigation"
import { twoFactorLoginChallengeEnabled } from "@/lib/two-factor-enrolment"
import { TwoFactorVerifyForm } from "./verify-form"
export default function TwoFactorPage() {
  // Login challenge off (owner, 2026-12-19): nobody is sent here; stale links go to login.
  if (!twoFactorLoginChallengeEnabled()) redirect("/login")
  return (
    <main className="mx-auto grid min-h-svh w-full max-w-md content-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Verify your identity</h1>
      <p className="text-sm text-muted-foreground">Enter a code from your authenticator app or use one recovery code.</p>
      <TwoFactorVerifyForm />
    </main>
  )
}
