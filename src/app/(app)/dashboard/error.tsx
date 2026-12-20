"use client"

import { useEffect } from "react"
import { Button } from "@/components/ui/button"
import { Mascot } from "@/components/fun/mascot"

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app-error]", error.digest ?? error.message)
    // Transient pool/render failures clear on one retry: do it automatically once per page load
    // instead of leaving staff on the error screen after a refresh.
    const key = "meptor-error-auto-retry"
    try {
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1")
        const t = setTimeout(reset, 800)
        return () => clearTimeout(t)
      }
    } catch {}
  }, [error, reset])

  return (
    <div className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <Mascot name="curious-ghost" size={150} plain />
      <h2 className="text-lg font-semibold">Something went wrong</h2>
      <p className="text-sm text-muted-foreground">This page didn&apos;t load. Try again?</p>
      {error.digest && <p className="text-xs text-muted-foreground">Reference: {error.digest}</p>}
      <div className="flex gap-2">
        <Button onClick={() => reset()}>Try again</Button>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      </div>
    </div>
  )
}
