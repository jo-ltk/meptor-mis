"use client"
import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { authClient } from "@/lib/auth-client"
import { mfaSetupErrorMessage } from "@/lib/mfa-error"
import { confirmDialog } from "@/components/confirm-dialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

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
    const r = await authClient.twoFactor.enable({ password, issuer: "Meptor MIS", method: "totp" })
    setBusy(false)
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
    const r = await authClient.twoFactor.verifyTotp({ code, trustDevice: false })
    setBusy(false)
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
    toast.success("Multi-factor authentication enabled.", {
      description: "You will be asked for a code from your authenticator app when you sign in.",
    })
    router.refresh()
  }

  async function rotateCodes() {
    if (!password) {
      setError("Enter your current password before rotating recovery codes.")
      return
    }
    if (
      !(await confirmDialog({
        title: "Replace every existing recovery code?",
        description: "Old codes will stop working immediately.",
        confirmLabel: "Replace codes",
        destructive: true,
      }))
    )
      return
    setBusy(true)
    setError(null)
    const r = await authClient.twoFactor.generateBackupCodes({ password })
    setBusy(false)
    if (r.error) {
      setError("Could not rotate recovery codes. Check your current password and try again.")
      return
    }
    setCodes(r.data.backupCodes)
    setShowCodes(true)
    toast.success("Recovery codes rotated.", { description: "Save the new codes now. The old ones no longer work." })
  }

  async function disable() {
    if (
      !(await confirmDialog({
        title: "Disable multi-factor authentication?",
        description: "Sign-in will no longer ask for an authenticator code on this account.",
        confirmLabel: "Disable MFA",
        destructive: true,
      }))
    )
      return
    setBusy(true)
    setError(null)
    const r = await fetch("/api/auth/two-factor/disable", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    })
    setBusy(false)
    if (!r.ok) {
      setError("Could not disable MFA. Check your password and try again.")
      return
    }
    setCodes([])
    setPending(false)
    toast.success("Multi-factor authentication disabled.", { description: "Sign-in will no longer ask for an authenticator code." })
    router.refresh()
  }

  return (
    <div className="grid max-w-2xl gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Authenticator app</CardTitle>
          <CardDescription>
            {enabled ? "A second factor is required at sign-in." : "Enable an authenticator app and save your recovery codes."}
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
              {!password && <p className="text-xs text-muted-foreground">Enter your current password to start setup.</p>}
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
                <AlertTitle>Save the recovery codes before confirming</AlertTitle>
                <AlertDescription>
                  Scan or enter this authenticator URI in your authenticator app. Store the recovery codes in a password manager. Each
                  recovery code works once.
                </AlertDescription>
              </Alert>
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium">Setup key</span>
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
              <div className="grid grid-cols-2 gap-2 font-mono text-sm">
                {codes.map((x) => (
                  <code key={x} className="rounded bg-muted p-2">
                    {x}
                  </code>
                ))}
              </div>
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
                {busy ? "Verifying…" : "Confirm and enable MFA"}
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
            <>
              <label className="grid gap-2 text-sm">
                Current password
                <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <Button variant="outline" onClick={rotateCodes} disabled={busy || !password}>
                {busy ? "Updating…" : "Rotate recovery codes"}
              </Button>
              <Button variant="destructive" onClick={disable} disabled={busy || !password}>
                {busy ? "Updating…" : "Disable MFA"}
              </Button>
              {showCodes && (
                <>
                  <Alert>
                    <AlertTitle>Save your new recovery codes</AlertTitle>
                    <AlertDescription>All previous recovery codes are now invalid. Each new code can be used once.</AlertDescription>
                  </Alert>
                  <div className="grid grid-cols-2 gap-2 font-mono text-sm">
                    {codes.map((x) => (
                      <code key={x} className="rounded bg-muted p-2">
                        {x}
                      </code>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>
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
    const r = await authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: true })
    setBusy(false)
    if (r.error) return setError(r.error.message || "Could not change password. Check current password.")
    setCurrent(""); setNext(""); setConfirm("")
    toast.success("Password changed")
  }
  return (
    <Card>
      <CardHeader><CardTitle>Change password</CardTitle>
      <CardDescription>Enter current password, then your new password. Other sessions are signed out.</CardDescription></CardHeader>
      <CardContent className="grid gap-3">
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <Input type="password" autoComplete="current-password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        <Input type="password" autoComplete="new-password" placeholder="New password (min 10 characters)" value={next} onChange={(e) => setNext(e.target.value)} />
        <Input type="password" autoComplete="new-password" placeholder="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <Button onClick={submit} disabled={busy || !current || !next || !confirm}>{busy ? "Changing…" : "Change password"}</Button>
      </CardContent>
    </Card>
  )
}
