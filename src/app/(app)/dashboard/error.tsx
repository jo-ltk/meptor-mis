"use client"

import { useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Mascot } from "@/components/fun/mascot"

export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error("[app-error]", error.digest ?? error.message)
    // retry() asks the server for the page again; reset() would only redraw the answer that failed.
    // Transient pool/render failures clear on one retry: do it automatically once per page load
    // instead of leaving staff on the error screen after a refresh.
    // Once per path per minute, not once per session: a second transient failure
    // (e.g. candidates list after an earlier page) still recovers by itself,
    // while a genuinely broken page cannot loop.
    const key = `meptor-error-auto-retry:${window.location.pathname}`
    try {
      const last = Number(sessionStorage.getItem(key) ?? 0)
      if (Date.now() - last > 60_000) {
        sessionStorage.setItem(key, String(Date.now()))
        const t = setTimeout(retry, 800)
        return () => clearTimeout(t)
      }
    } catch {}
  }, [error, retry])

  return (
    <div className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <Mascot name="curious-ghost" size={150} plain />
      <h2 className="text-lg font-semibold">Something went wrong</h2>
      <p className="text-sm text-muted-foreground">This page didn&apos;t load. Try again?</p>
      {error.digest && <p className="text-xs text-muted-foreground">Reference: {error.digest}</p>}
      <div className="flex gap-2">
        <Button onClick={() => retry()}>Try again</Button>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      </div>
    </div>
  )
}
