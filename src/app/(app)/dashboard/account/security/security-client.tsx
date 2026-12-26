"use client"
import { useState } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { authClient } from "@/lib/auth-client"
import { mfaSetupErrorMessage } from "@/lib/mfa-error"
import { settleAction } from "@/lib/use-action"
import { confirmDialog } from "@/components/confirm-dialog"
import { Disclosure } from "@/components/sdk/disclosure"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

/** The answer of one request, or null after saying why when it fails or takes longer than 15 seconds. */
export async function answerOrSay<T>(call: () => Promise<T>, say: (message: string) => void): Promise<T | null> {
  let answer: T | null = null
  await settleAction(async () => {
    answer = await call()
  }, say)
  return answer
}

/**
 * Authenticator (TOTP) setup and recovery codes.
 * `required`: this owner/admin was redirected here by the forced-enrolment gate, so a
 * successful setup continues straight to the dashboard (full load, so no cached page or
 * stale session state survives). `hasPassword`: enrolment verifies the current password,
 * so an account without one (for example Google-only sign-in) is told how to set a
 * password instead of being shown a form that can only fail.
 */
export function AccountSecurity({
  enabled,
  required = false,
  hasPassword = true,
}: {
  enabled: boolean
  required?: boolean
  hasPassword?: boolean
}) {
  const router = useRouter()
  const [password, setPassword] = useState("")
  const [code, setCode] = useState("")
  const [uri, setUri] = useState("")
  const [codes, setCodes] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const [showCodes, setShowCodes] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function enable() {
    setBusy(true)
    setError(null)
    const r = await answerOrSay(() => authClient.twoFactor.enable({ password, issuer: "Meptor MIS", method: "totp" }), setError)
    setBusy(false)
    if (!r) return
    if (r.error) {
      setError(mfaSetupErrorMessage(r.error))
      return
    }
    if (r.data.method !== "totp") {
      setError("Authenticator setup is unavailable.")
      return
    }
    setUri(r.data.totpURI)
    setCodes(r.data.backupCodes)
    setPending(true)
  }

  async function verifySetup() {
    setBusy(true)
    setError(null)
    const r = await answerOrSay(() => authClient.twoFactor.verifyTotp({ code, trustDevice: false }), setError)
    setBusy(false)
    if (!r) return
    if (r.error) {
      setError("That authenticator code was not accepted.")
      return
    }
    setPending(false)
    if (required) {
      // Recovery codes were shown (and had to be saved) before confirming; go to the dashboard.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load is the point (session state changed)
      window.location.href = "/dashboard"
      return
    }
    toast.success("Two-step sign-in is on.", {
      description: "You will be asked for a code from your authenticator app when you sign in.",
    })
    router.refresh()
  }

  async function rotateCodes() {
    if (!password) {
      setError("Type your current password first.")
      return
    }
    if (
      !(await confirmDialog({
        title: "Get new recovery codes?",
        description: "Old codes will stop working immediately.",
        confirmLabel: "Replace codes",
        destructive: true,
      }))
    )
      return
    setBusy(true)
    setError(null)
    const r = await answerOrSay(() => authClient.twoFactor.generateBackupCodes({ password }), setError)
    setBusy(false)
    if (!r) return
    if (r.error) {
      setError("You did not get new codes. Check your current password and try again.")
      return
    }
    setCodes(r.data.backupCodes)
    setShowCodes(true)
    toast.success("New recovery codes are ready.", { description: "Save the new codes now. The old ones no longer work." })
  }

  async function disable() {
    if (
      !(await confirmDialog({
        title: "Turn off two-step sign-in?",
        description: "Sign-in will no longer ask for an authenticator code on this account.",
        confirmLabel: "Turn off",
        destructive: true,
      }))
    )
      return
    setBusy(true)
    setError(null)
    const r = await answerOrSay(
      () =>
        fetch("/api/auth/two-factor/disable", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password }),
        }),
      setError,
    )
    setBusy(false)
    if (!r) return
    if (!r.ok) {
      setError("Two-step sign-in was not turned off. Check your password and try again.")
      return
    }
    setCodes([])
    setPending(false)
    toast.success("Two-step sign-in is off.", { description: "Sign-in will no longer ask for an authenticator code." })
    router.refresh()
  }

  return (
    <div className="grid max-w-2xl gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Two-step sign-in</CardTitle>
          <CardDescription>
            {enabled
              ? "It is on. We ask for a code from your phone when you sign in."
              : "Keep others out: signing in then also needs a code from your phone."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {!enabled && !pending && !hasPassword && (
            <Alert>
              <AlertTitle>Set a password first</AlertTitle>
              <AlertDescription>
                Authenticator setup confirms your current password, and this account does not have one yet (for example, it signs in with
                Google). Use{" "}
                <Link href="/login/forgot-password" className="font-medium underline underline-offset-4">
                  Forgot password
                </Link>{" "}
                to set a password for your email address, sign in again, then return here to enable two-step verification.
              </AlertDescription>
            </Alert>
          )}
          {!enabled && !pending && hasPassword && (
            <>
              <label className="grid gap-2 text-sm">
                Current password
                <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <Button onClick={enable} disabled={busy || !password}>
                {busy ? "Starting…" : "Set up authenticator"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Not sure of the password?{" "}
                <Link href="/login/forgot-password" className="font-medium underline underline-offset-4">
                  Forgot password
                </Link>
              </p>
            </>
          )}
          {pending && (
            <>
              <Alert>
                <AlertTitle>Save the recovery codes first</AlertTitle>
                <AlertDescription>
                  If you lose your phone, a recovery code lets you in. Each one works once. Keep them somewhere safe.
                </AlertDescription>
              </Alert>
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium">1. Add this key to your authenticator app</span>
                <span className="text-xs text-muted-foreground">
                  In Google Authenticator, Microsoft Authenticator or similar, choose “Enter a setup key” and type or paste this key. Choose
                  “Time based”.
                </span>
                <div className="flex gap-2">
                  <code className="min-w-0 flex-1 break-all rounded border bg-muted p-3 font-mono text-sm tracking-wider">
                    {setupKey(uri)}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void navigator.clipboard.writeText(setupKey(uri).replace(/ /g, ""))}
                  >
                    Copy
                  </Button>
                </div>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Full setup link</summary>
                  <code className="mt-1 block break-all rounded border bg-muted p-2">{uri}</code>
                </details>
              </div>
              <p className="text-sm font-medium">2. Save these recovery codes</p>
              <CodeList codes={codes} />
              <p className="text-sm font-medium">3. Type the code your app shows now</p>
              <label className="grid gap-2 text-sm">
                Six-digit code
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  maxLength={8}
                />
              </label>
              <Button onClick={verifySetup} disabled={busy || code.length < 6}>
                {busy ? "Verifying…" : "Turn on two-step sign-in"}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setPending(false)
                  setCodes([])
                  setUri("")
                }}
              >
                Cancel setup
              </Button>
            </>
          )}
          {enabled && (
            <Disclosure title="Change or turn off" summary="New recovery codes, or stop using a code">
              <label className="grid gap-2 text-sm">
                Current password
                <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <Button variant="outline" onClick={rotateCodes} disabled={busy || !password}>
                {busy ? "Updating…" : "Get new recovery codes"}
              </Button>
              <Button variant="destructive" onClick={disable} disabled={busy || !password}>
                {busy ? "Updating…" : "Turn off two-step sign-in"}
              </Button>
              {showCodes && (
                <>
                  <Alert>
                    <AlertTitle>Save your new recovery codes</AlertTitle>
                    <AlertDescription>All previous recovery codes are now invalid. Each new code can be used once.</AlertDescription>
                  </Alert>
                  <CodeList codes={codes} />
                </>
              )}
            </Disclosure>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function CodeList({ codes }: { codes: string[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 font-mono text-sm">
      {codes.map((x) => (
        <code key={x} className="rounded bg-muted p-2 break-all">
          {x}
        </code>
      ))}
    </div>
  )
}

/** The secret inside an otpauth:// link, grouped in fours for easier typing ("JBSW Y3DP …"). */
function setupKey(uri: string): string {
  const secret = (() => {
    try {
      return new URL(uri).searchParams.get("secret") ?? ""
    } catch {
      return ""
    }
  })()
  return secret.replace(/(.{4})(?=.)/g, "$1 ")
}

/** Change password: current + new (min 10), revokes other sessions. */
export function ChangePassword() {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function submit() {
    setError(null)
    if (next.length < 10) return setError("Use at least 10 characters for the new password.")
    if (next !== confirm) return setError("New passwords do not match.")
    setBusy(true)
    const r = await answerOrSay(() => authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: true }), setError)
    setBusy(false)
    if (!r) return
    if (r.error) return setError(r.error.message || "Could not change password. Check current password.")
    setCurrent("")
    setNext("")
    setConfirm("")
    toast.success("Password changed")
  }
  const fields = [
    ["Old password", "current-password", current, setCurrent],
    ["New password (10 characters or more)", "new-password", next, setNext],
    ["New password again", "new-password", confirm, setConfirm],
  ] as const
  return (
    <Disclosure title="Change password" summary="Your other devices are signed out" className="bg-card">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {fields.map(([label, autoComplete, value, set]) => (
        <label key={label} className="grid gap-2 text-sm">
          {label}
          <Input type="password" autoComplete={autoComplete} value={value} onChange={(e) => set(e.target.value)} />
        </label>
      ))}
      <Button onClick={submit} disabled={busy || !current || !next || !confirm}>
        {busy ? "Changing…" : "Save new password"}
      </Button>
    </Disclosure>
  )
}
