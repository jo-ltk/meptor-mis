"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { XIcon } from "lucide-react"
import { showTip, tipAfterSave } from "@/lib/next-step-tip"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { SAVED } from "@/lib/saved-message"

/**
 * Success feedback after a server-action redirect (?saved=…, e.g. "Quotation marked as sent.").
 * The message belongs to the page the redirect landed on only:
 * - ?saved= is stripped from the URL on mount (history.replaceState, no navigation), so a refresh,
 *   a back/forward return, or an in-page link that carries the query cannot resurrect it on
 *   another page — which is how the quotation success message used to follow staff around;
 * - if this banner instance survives a client-side route change (same tree position on the next
 *   page), it hides itself instead of showing the previous page's message there;
 * - it can be dismissed with the close button.
 * A save that has a next step says so in the tip instead (next-step-tip.tsx).
 */
export function SavedBanner({ saved }: { saved: string }) {
  const pathname = usePathname()
  const [shownOn] = useState(pathname)
  const [dismissed, setDismissed] = useState(false)
  // Once: coming back to this page with the browser's Back draws it again.
  const told = useRef(false)
  useLayoutEffect(() => {
    const tip = told.current ? null : tipAfterSave(pathname, saved)
    told.current = true
    if (tip && showTip(tip)) setDismissed(true)
  }, [pathname, saved])
  const recordsChanged = useRecordsChanged(["notifications"])

  // A Business Development save has just landed here: the bell's follow-up, payment and quotation counts are asked for again.
  useEffect(() => recordsChanged(), [recordsChanged])

  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has("saved")) return
    url.searchParams.delete("saved")
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`)
  }, [])

  if (dismissed || pathname !== shownOn) return null
  return (
    <div role="status" className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
      <span className="min-w-0 flex-1">{SAVED[saved]}</span>
      <button
        type="button"
        aria-label="Dismiss message"
        className="shrink-0 rounded-full p-1 text-muted-foreground hover:bg-primary/10 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/45 focus-visible:outline-none"
        onClick={() => setDismissed(true)}
      >
        <XIcon className="size-4" aria-hidden />
      </button>
    </div>
  )
}
