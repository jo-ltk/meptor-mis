"use client"
import { safeRedirectPath } from "@/lib/safe-redirect"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { authClient } from "@/lib/auth-client"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export function TwoFactorVerifyForm() {
  const router = useRouter()
  const [code, setCode] = useState("")
  const [backup, setBackup] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      // A hung request used to leave "Checking…" forever with no error and no way to retry.
      const verify = backup
        ? authClient.twoFactor.verifyBackupCode({ code: code.trim(), disableSession: false })
        : authClient.twoFactor.verifyTotp({ code: code.trim(), trustDevice: false })
      const result = await Promise.race([
        verify,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 15_000)),
      ])
      if (result.error) {
        const status = (result.error as { status?: number }).status
        setError(
          status === 429
            ? "Too many attempts. Wait a minute, then enter a fresh code."
            : backup
              ? "That recovery code was not accepted. Check it and try again."
              : "That code was not accepted. Codes change every 30 seconds — enter the current one and try again.",
        )
        setCode("")
        return
      }
      let dest = "/dashboard"
      try {
        dest = sessionStorage.getItem("mis.post-2fa.next") || "/dashboard"
        sessionStorage.removeItem("mis.post-2fa.next")
      } catch {}
      dest = safeRedirectPath(dest)
      router.replace(dest)
      router.refresh()
    } catch (err) {
      setError(
        err instanceof Error && err.message === "timeout"
          ? "Checking the code timed out. Check your connection and try again with a fresh code."
          : "We could not check that code. Check your connection and try again.",
      )
      setCode("")
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <label className="grid gap-2 text-sm">
        {backup ? "Recovery code" : "Authenticator code"}
        <Input
          autoComplete="one-time-code"
          inputMode="text"
          value={code}
          onChange={(e) => { setCode(e.target.value); if (error) setError(null) }}
          required
          maxLength={32}
        />
      </label>
      <Button disabled={busy}>{busy ? "Checking…" : "Verify and sign in"}</Button>
      <Button
        type="button"
        variant="link"
        onClick={() => {
          setBackup(!backup)
          setCode("")
          setError(null)
        }}
      >
        {backup ? "Use authenticator app" : "Use a recovery code"}
      </Button>
    </form>
  )
}
