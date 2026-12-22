"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { useTheme } from "next-themes"
import { toast, Toaster as Sonner, useSonner, type ToasterProps } from "sonner"
import { createToastClock, leftOnScreen, TOAST_MS } from "@/lib/toast-lifetime"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

/** Toast ids with this prefix survive navigation (messages about the whole session, not one page). */
export const PERSISTENT_TOAST_PREFIX = "persist:"

export const isPersistentToast = (id: string | number | undefined) => typeof id === "string" && id.startsWith(PERSISTENT_TOAST_PREFIX)

/**
 * Query parameters that make a URL a different page, not just a different view of it: lead type
 * (?type=employer), income section (?section=hr) and tabbed pages (?tab=…). View parameters (period,
 * search, cursor, the open record) are deliberately excluded: changing a filter, or closing a record
 * sheet that drops ?lead=, must not kill the "Saved" toast that action just raised.
 */
const PAGE_IDENTITY_PARAMS = ["type", "section", "tab"] as const

/**
 * A new search or date range is a new set of results: a message about the previous one is stale. It only clears what is
 * showing; toasts raised afterwards on the same page are unaffected.
 */
const RESULT_PARAMS = ["q", "preset", "period", "from", "to"] as const

function pageIdentity(pathname: string, params: URLSearchParams) {
  const identity = PAGE_IDENTITY_PARAMS.map((k) => params.get(k) ?? "").join("|")
  return identity === "||" ? pathname : `${pathname}?${identity}`
}

/**
 * Toasts belong to the page that raised them. The toaster lives in the root layout, so without this a stale
 * "Record archived" (or an error) followed the user across pages until it timed out, covering the next page's
 * controls. Two cases:
 * - toasts showing when the page changes (pathname, or an identity parameter above — the pathname alone
 *   missed tab/section switches, which are different pages to the user) are dismissed;
 * - a toast that arrives after a navigation but before the user has pressed, typed or submitted anything on the new
 *   page is a late answer to something done on the previous page (a slow save that finished after the user moved
 *   on), so it is dropped too.
 * Same-page refreshes keep their toast; ids starting with `persist:` are never dismissed here.
 *
 * Returns a number that changes when the toaster must be drawn afresh: in a background tab sonner cannot take a toast off the screen (its
 * removal waits for an animation frame), so an expired or left-behind toast was still there, on another page, when the user came back.
 */
function useRouteScopedToasts() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const page = pageIdentity(pathname, new URLSearchParams(searchParams.toString()))
  const { toasts } = useSonner()
  const results = RESULT_PARAMS.map((k) => searchParams.get(k) ?? "").join("|")
  const shownResults = useRef(results)
  useEffect(() => {
    if (shownResults.current === results) return
    shownResults.current = results
    for (const t of toast.getToasts()) if (!isPersistentToast(t.id)) toast.dismiss(t.id)
  }, [results])
  const currentPath = useRef(page)
  const interactionPath = useRef(page)
  const seen = useRef(new Set<string | number>())
  const [generation, setGeneration] = useState(0)
  const redrawIfLeft = useCallback(() => {
    // In a visible tab the toaster gets a moment to play its closing animation; a hidden one never plays it.
    const wait = document.visibilityState === "visible" ? 700 : 0
    setTimeout(() => {
      if (leftOnScreen(document.querySelectorAll("[data-sonner-toast]").length, toast.getToasts().length)) setGeneration((n) => n + 1)
    }, wait)
  }, [])
  const [clock] = useState(() =>
    createToastClock((id) => {
      toast.dismiss(id)
      redrawIfLeft()
    }),
  )
  useEffect(() => clock.sync(toasts), [clock, toasts])
  useEffect(() => () => clock.clear(), [clock])

  useEffect(() => {
    const dismissOnNavigate = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin) return
      const from = pageIdentity(window.location.pathname, new URLSearchParams(window.location.search))
      if (pageIdentity(url.pathname, url.searchParams) === from) return
      for (const t of toast.getToasts()) if (!isPersistentToast(t.id)) toast.dismiss(t.id)
    }
    document.addEventListener("click", dismissOnNavigate, true)
    // Back/forward has no link click to catch: dismiss as soon as the history entry changes, instead of
    // waiting for the new route to render (the toast visibly lingered on the previous page's name).
    const dismissOnPopState = () => {
      for (const t of toast.getToasts()) if (!isPersistentToast(t.id)) toast.dismiss(t.id)
    }
    window.addEventListener("popstate", dismissOnPopState)
    return () => {
      document.removeEventListener("click", dismissOnNavigate, true)
      window.removeEventListener("popstate", dismissOnPopState)
    }
  }, [])

  useEffect(() => {
    const mark = () => {
      interactionPath.current = pageIdentity(window.location.pathname, new URLSearchParams(window.location.search))
    }
    const options = { capture: true, passive: true }
    window.addEventListener("pointerdown", mark, options)
    window.addEventListener("keydown", mark, options)
    window.addEventListener("submit", mark, options)
    return () => {
      window.removeEventListener("pointerdown", mark, options)
      window.removeEventListener("keydown", mark, options)
      window.removeEventListener("submit", mark, options)
    }
  }, [])

  useEffect(() => {
    if (currentPath.current === page) return
    currentPath.current = page
    // Ids are judged afresh on the new page: a toast reusing an id from the previous page (for example
    // "income-record") must not inherit the old toast's "already seen" pass.
    seen.current.clear()
    for (const t of toast.getToasts()) if (!isPersistentToast(t.id)) toast.dismiss(t.id)
    redrawIfLeft()
  }, [page, redrawIfLeft])

  useEffect(() => {
    for (const t of toasts) {
      if (seen.current.has(t.id)) continue
      seen.current.add(t.id)
      if (!isPersistentToast(t.id) && interactionPath.current !== currentPath.current) toast.dismiss(t.id)
    }
    // Forget ids that are gone, so a reused id (for example "vacancy-validation") is judged afresh next time.
    const live = new Set(toasts.map((t) => t.id))
    for (const id of seen.current) if (!live.has(id)) seen.current.delete(id)
  }, [toasts])
  return generation
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()
  const generation = useRouteScopedToasts()

  return (
    <Sonner
      key={generation}
      theme={theme as ToasterProps["theme"]}
      duration={TOAST_MS}
      closeButton
      visibleToasts={3}
      className="toaster group"
      icons={{
        success: (
          <span className="toast-icon-chip">
            <CircleCheckIcon className="size-4" />
          </span>
        ),
        info: (
          <span className="toast-icon-chip">
            <InfoIcon className="size-4" />
          </span>
        ),
        warning: (
          <span className="toast-icon-chip">
            <TriangleAlertIcon className="size-4" />
          </span>
        ),
        error: (
          <span className="toast-icon-chip">
            <OctagonXIcon className="size-4" />
          </span>
        ),
        loading: (
          <span className="toast-icon-chip">
            <Loader2Icon className="size-4 animate-spin" />
          </span>
        ),
      }}
      offset={{ top: 72, right: 24 }}
      mobileOffset={{ top: 16, left: 16, right: 16 }}
      style={
        {
          // Above dialogs (z-50/60) so error feedback is never dimmed, below menus/popovers (z-[80])
          // so a toast can never cover an open dropdown. Sonner's default is 999999999.
          zIndex: 70,
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-lg)",
          // One standard toast size everywhere (sonner falls back to full width on phones).
          "--width": "380px",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
