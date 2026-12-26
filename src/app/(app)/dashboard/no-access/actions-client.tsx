"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

/** Full page loads on purpose: nothing of the earlier answer or of this account stays in the tab. */
export function NoAccessActions() {
  const [busy, setBusy] = useState<"check" | "leave" | null>(null)
  const [failed, setFailed] = useState(false)
  const leave = async () => {
    setBusy("leave")
    setFailed(false)
    try {
      const { error } = await (await import("@/lib/auth-client")).authClient.signOut()
      if (error) throw error
      window.location.assign("/login")
    } catch {
      setFailed(true)
      setBusy(null)
    }
  }
  return (
    <>
      <div className="flex flex-wrap justify-center gap-2">
        <Button aria-busy={busy === "leave" || undefined} disabled={busy === "check"} onClick={() => void leave()}>
          {busy === "leave" && <Spinner />}
          Sign out
        </Button>
        <Button
          variant="outline"
          aria-busy={busy === "check" || undefined}
          disabled={busy === "leave"}
          onClick={() => {
            setBusy("check")
            window.location.assign("/dashboard")
          }}
        >
          {busy === "check" && <Spinner />}
          Check again
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          You could not be signed out. Check your internet connection and try again.
        </p>
      )}
    </>
  )
}
