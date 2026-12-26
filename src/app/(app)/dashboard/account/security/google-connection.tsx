"use client"
import { useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { authClient } from "@/lib/auth-client"
import { googleErrorMessage } from "@/lib/auth-adapter"
import { confirmDialog } from "@/components/confirm-dialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { answerOrSay } from "./security-client"

const LINK_ERRORS: Record<string, string> = {
  email_does_not_match: "That Google account uses a different email address. Choose the Google account with your Meptor email.",
  account_already_linked_to_different_user: "That Google account is already connected to another Meptor user.",
  unable_to_link_account: "Google could not be connected. Google must confirm the email address is verified.",
}

/**
 * Connect or disconnect Google sign-in for the signed-in user. Linking is explicit (never by matching email at sign-in), and the
 * Google email must equal the account email. Password sign-in stays available, so disconnecting never locks anyone out.
 */
export function GoogleConnection({ accountId, twoFactorEnabled }: { accountId: string | null; twoFactorEnabled: boolean }) {
  const linked = accountId !== null
  const router = useRouter()
  const params = useSearchParams()
  const code = params.get("error")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(code ? (LINK_ERRORS[code] ?? googleErrorMessage(code)) : null)

  async function connect() {
    setBusy(true)
    setError(null)
    const r = await answerOrSay(
      () =>
        authClient.linkSocial({
          provider: "google",
          callbackURL: "/dashboard/account/security",
          errorCallbackURL: "/dashboard/account/security",
        }),
      setError,
    )
    if (!r) return setBusy(false)
    if (r.error) {
      setBusy(false)
      setError("Google could not be connected. Try again in a moment.")
    }
    // On success the browser is on its way to Google.
  }

  async function disconnect() {
    if (
      !(await confirmDialog({
        title: "Disconnect Google?",
        description: "You will sign in with your email and password only.",
        confirmLabel: "Disconnect",
        destructive: true,
      }))
    )
      return
    if (!accountId) return
    setBusy(true)
    setError(null)
    const r = await answerOrSay(() => authClient.unlinkAccount({ accountId }), setError)
    setBusy(false)
    if (!r) return
    if (r.error) {
      setError("Google could not be disconnected. Try again in a moment.")
      return
    }
    toast.success("Google sign-in disconnected.", { description: "You can connect it again from this page at any time." })
    router.refresh()
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Google sign-in</CardTitle>
        <CardDescription>
          {linked
            ? "You can sign in with Google or with your email and password."
            : "Connect the Google account that uses your Meptor email, then use “Continue with Google” on the sign-in page."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {twoFactorEnabled && (
          <Alert>
            <AlertDescription>
              You use two-step sign-in, so you sign in with your email, password and a code. Google is not used.
            </AlertDescription>
          </Alert>
        )}
        {linked ? (
          <Button variant="outline" onClick={disconnect} disabled={busy}>
            {busy ? "Updating…" : "Disconnect Google"}
          </Button>
        ) : (
          !twoFactorEnabled && (
            <Button onClick={connect} disabled={busy}>
              {busy ? "Opening Google…" : "Connect Google"}
            </Button>
          )
        )}
      </CardContent>
    </Card>
  )
}
