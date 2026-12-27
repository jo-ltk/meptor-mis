"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { useTheme } from "next-themes"
import { toast, Toaster as Sonner, useSonner, type ToasterProps } from "sonner"
import { bindPersistentLayer } from "@ui-sdk/core"
import { createToastClock, leftOnScreen, TOAST_MS, type LiveToast } from "@/lib/toast-lifetime"
import { InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"
import { DrawnCheck } from "@/components/ui/busy-label"
import { useIsMobile } from "@/hooks/use-mobile"

/** How often toasts are checked against their time while any is alive or drawn. */
const TICK_MS = 500

const dismissAll = () => {
  for (const t of toast.getToasts()) toast.dismiss(t.id)
}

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
 * Same-page refreshes keep their toast. No toast is exempt, whatever its type, id or duration.
 *
 * Returns a number that changes when the toaster must be drawn afresh: in a background tab sonner cannot take a toast off the screen (its
 * removal waits for an animation frame), so an expired or left-behind toast was still there, on another page, when the user came back.
 * It used to be redrawn only once and only when no other toast was alive, so an error next to any other message stayed.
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
    dismissAll()
  }, [results])
  const currentPath = useRef(page)
  const interactionPath = useRef(page)
  const seen = useRef(new Set<string | number>())
  const [generation, setGeneration] = useState(0)
  // Looks again every tick, so nothing depends on one check at the right moment. A closing animation gets a moment to finish first.
  const leftSince = useRef<number | null>(null)
  const redrawIfLeft = useCallback(() => {
    const drawn = document.querySelectorAll("[data-sonner-toast]").length
    if (!leftOnScreen(drawn, toast.getToasts().length)) return void (leftSince.current = null)
    const now = Date.now()
    leftSince.current ??= now
    if (document.visibilityState === "visible" && now - leftSince.current < 700) return
    leftSince.current = null
    setGeneration((n) => n + 1)
  }, [])
  const [clock] = useState(() => createToastClock((id) => toast.dismiss(id)))
  const tick = useCallback(() => {
    // The list of live toasts itself, not React's copy of it: that copy is late in a background tab.
    clock.sweep(toast.getToasts() as LiveToast[])
    redrawIfLeft()
  }, [clock, redrawIfLeft])
  useEffect(() => {
    tick()
    const timer = setInterval(tick, TICK_MS)
    // A background tab runs its timers late: judge what is on screen the moment the user is back.
    const events = ["focus", "pageshow"] as const
    document.addEventListener("visibilitychange", tick)
    for (const e of events) window.addEventListener(e, tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
      for (const e of events) window.removeEventListener(e, tick)
    }
  }, [tick])
  useEffect(tick, [tick, toasts])

  useEffect(() => {
    const dismissOnNavigate = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin) return
      const from = pageIdentity(window.location.pathname, new URLSearchParams(window.location.search))
      if (pageIdentity(url.pathname, url.searchParams) === from) return
      dismissAll()
    }
    document.addEventListener("click", dismissOnNavigate, true)
    // A new save: what is still showing is about the one before.
    window.addEventListener("submit", dismissAll, true)
    // Back/forward has no link click to catch: dismiss as soon as the history entry changes, instead of
    // waiting for the new route to render (the toast visibly lingered on the previous page's name).
    const dismissOnPopState = () => {
      dismissAll()
    }
    window.addEventListener("popstate", dismissOnPopState)
    return () => {
      document.removeEventListener("click", dismissOnNavigate, true)
      window.removeEventListener("submit", dismissAll, true)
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
    dismissAll()
    redrawIfLeft()
  }, [page, redrawIfLeft])

  useEffect(() => {
    // The latest answer replaces the ones before it: "Saved" of an edit stayed beside "Archived" and read as its result.
    if (toasts.some((t) => !seen.current.has(t.id)))
      for (const t of toasts) if (seen.current.has(t.id) && t.type !== "loading") toast.dismiss(t.id)
    for (const t of toasts) {
      if (seen.current.has(t.id)) continue
      seen.current.add(t.id)
      if (interactionPath.current !== currentPath.current) toast.dismiss(t.id)
    }
    // Forget ids that are gone, so a reused id (for example "vacancy-validation") is judged afresh next time.
    const live = new Set(toasts.map((t) => t.id))
    for (const id of seen.current) if (!live.has(id)) seen.current.delete(id)
  }, [toasts])
  return generation
}

/**
 * ui-sdk dialogs open in the browser's top layer, above every z-index: an error raised from inside one (sharing a CV, deleting a vacancy from
 * the employer's record) was drawn behind its backdrop and looked like no answer at all. A message that comes while such a dialog is open
 * takes the toaster into the top layer too, and a press on it does not count as a press outside the dialog.
 */
function useToastsAboveDialogs(generation: number) {
  const count = useSonner().toasts.length
  useEffect(() => {
    const el = count ? document.querySelector<HTMLElement>("[data-sonner-toaster]") : null
    if (!el?.showPopover) return
    if (!el.matches(":popover-open") && !document.querySelector(':is([role="dialog"], [role="alertdialog"]):popover-open')) return
    el.setAttribute("popover", "manual")
    if (!el.matches(":popover-open")) el.showPopover()
    return bindPersistentLayer(el)
  }, [count, generation])
}

/**
 * Messages start under the top bar wherever it is: a trial or preview banner above it moves it down until the page is scrolled, and a
 * fixed offset then put the message over the bar. `--toast-shift` is that extra distance. `--toast-center` is the middle of the page beside
 * the sidebar: in the middle of the window a message covered the page's title.
 */
function useToastsBelowHeader() {
  const count = useSonner().toasts.length
  useEffect(() => {
    if (!count) return
    const root = document.documentElement
    const place = () => {
      const bar = document.querySelector('[data-slot="app-navbar"]')?.getBoundingClientRect()
      root.style.setProperty("--toast-center", bar ? `${Math.round(bar.left + bar.width / 2)}px` : "50%")
      root.style.setProperty("--toast-shift", `${bar ? Math.max(0, Math.round(bar.bottom - bar.height)) : 0}px`)
    }
    place()
    window.addEventListener("scroll", place, { passive: true })
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("scroll", place)
      window.removeEventListener("resize", place)
    }
  }, [count])
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()
  const generation = useRouteScopedToasts()
  const isMobile = useIsMobile()
  useToastsAboveDialogs(generation)
  useToastsBelowHeader()

  return (
    <Sonner
      key={generation}
      theme={theme as ToasterProps["theme"]}
      // Never over a button: page actions are at the top right, on phones across the top, and Save at the bottom (84px keeps clear of it).
      position={isMobile ? "bottom-center" : "top-center"}
      duration={TOAST_MS}
      closeButton
      expand
      // Otherwise sonner asks the browser for it, which then has to style the whole page first.
      dir="ltr"
      gap={12}
      visibleToasts={3}
      className="toaster group"
      icons={{
        success: (
          <span className="toast-icon-chip">
            <DrawnCheck />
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
      offset={{ top: 72, bottom: 84 }}
      mobileOffset={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 84px)", left: 16, right: 16 }}
      style={
        {
          // Order: page < table parts (10) < sidebar (10/20) < header (40) < dialogs (50/60) < toasts (70) < menus (80), so error feedback is
          // never dimmed and a toast never covers an open dropdown. Sonner's default is 999999999.
          zIndex: 70,
          marginTop: "var(--toast-shift, 0px)",
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-lg)",
          // One standard toast size everywhere (sonner falls back to full width on phones).
          "--width": "min(380px, calc(100vw - 32px))",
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
