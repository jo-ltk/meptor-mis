"use client"

import { useEffect } from "react"
import "./(app)/globals.css"

export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    void import("@/lib/sentry-browser").then((s) => s.captureException(error))
    console.error("[global-error]", error.digest ?? error.message)
  }, [error])

  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center font-sans">
        <h2 className="text-lg font-semibold">Application error</h2>
        <p className="text-sm text-muted-foreground">An unexpected error occurred. Please try again.</p>
        <button
          type="button"
          onClick={() => retry()}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-strong"
        >
          Try again
        </button>
      </body>
    </html>
  )
}
