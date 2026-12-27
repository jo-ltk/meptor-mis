"use client"

import { useEffect, useState } from "react"
import { FlaskConicalIcon, XIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"

export const TRIAL_BANNER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000
export const TRIAL_BANNER_URGENT_INTERVAL_MS = 24 * 60 * 60 * 1000

export function TrialBanner({
  bannerKey,
  over,
  expiresAt,
  label = "TEST DEMO",
  children,
}: {
  bannerKey: string
  over: boolean
  expiresAt?: string | null
  label?: string
  children: React.ReactNode
}) {
  const [visible, setVisible] = useState(false)
  const storageKey = `meptor.trial-banner.dismissed.${bannerKey}`

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const dismissedAt = Number(window.localStorage.getItem(storageKey) ?? "0")
        const expiresIn = expiresAt ? new Date(expiresAt).getTime() - Date.now() : null
        const urgent = over || (expiresIn !== null && expiresIn <= TRIAL_BANNER_INTERVAL_MS)
        const interval = urgent ? TRIAL_BANNER_URGENT_INTERVAL_MS : TRIAL_BANNER_INTERVAL_MS
        setVisible(!dismissedAt || Date.now() - dismissedAt >= interval)
      } catch {
        setVisible(true)
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [storageKey, over, expiresAt])

  function dismiss() {
    try {
      window.localStorage.setItem(storageKey, String(Date.now()))
    } catch {
      // The banner can still be dismissed for this render when storage is unavailable.
    }
    setVisible(false)
  }

  if (!visible) return null

  return (
    <div
      role="status"
      className="relative mx-4 mt-2 flex items-center justify-center gap-x-2 rounded-lg bg-primary/10 px-9 py-1 text-center sm:mt-4 sm:gap-x-3 sm:px-10 sm:py-2 text-caption text-foreground md:mx-5"
    >
      <Badge variant="outline" className="shrink-0 gap-1 bg-card font-medium">
        <FlaskConicalIcon />
        {label}
      </Badge>
      <span>{children}</span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss this reminder"
        className="absolute top-1/2 right-1 inline-flex size-7 -translate-y-1/2 sm:right-2 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/45"
      >
        <XIcon className="size-4" aria-hidden />
      </button>
    </div>
  )
}
