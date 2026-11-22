"use client"

import { createContext, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

/** Only show the indicator when a navigation takes longer than this – fast clicks never flash it. */
export const SHOW_DELAY_MS = 150
/** Safety net: never leave the indicator up forever (e.g. a navigation that was cancelled). */
const MAX_VISIBLE_MS = 10_000

type Ctx = { begin: () => () => void }
const NavigationProgressContext = createContext<Ctx | null>(null)

/**
 * Global "something is loading" feedback for the signed-in app.
 * - Any click on an internal link starts it; it ends when the URL changes.
 * - Components that navigate with router.push inside useTransition call `useNavigationPending(pending)`.
 * It appears only after SHOW_DELAY_MS, as a thin bar at the top plus a small "Loading…" pill.
 */
export function NavigationProgressProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState(0)
  const [visible, setVisible] = useState(false)
  const linkPending = useRef(false)

  const begin = useCallback(() => {
    setActive((n) => n + 1)
    let done = false
    return () => {
      if (done) return
      done = true
      setActive((n) => Math.max(0, n - 1))
    }
  }, [])

  // Internal link clicks (sidebar, tables, cards…). Captured globally so every <Link>/<a> is covered.
  const endLink = useRef<(() => void) | null>(null)
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return
      const url = new URL(a.href, location.href)
      if (url.origin !== location.origin) return
      // Same page (or only a #hash change): nothing will load.
      if (url.pathname === location.pathname && url.search === location.search) return
      if (linkPending.current) return
      linkPending.current = true
      endLink.current = begin()
    }
    // Capture phase: next/link calls preventDefault() in its own (bubbling) handler, which runs first otherwise.
    document.addEventListener("click", onClick, true)
    return () => document.removeEventListener("click", onClick, true)
  }, [begin])

  const onUrlChange = useCallback(() => {
    linkPending.current = false
    endLink.current?.()
    endLink.current = null
  }, [])

  // Back/forward: the URL changes immediately, so there is nothing to show.
  useEffect(() => {
    window.addEventListener("popstate", onUrlChange)
    return () => window.removeEventListener("popstate", onUrlChange)
  }, [onUrlChange])

  // Debounce showing; hide immediately when idle; force-hide after MAX_VISIBLE_MS.
  const busy = active > 0
  useEffect(() => {
    if (!busy) return
    const show = setTimeout(() => setVisible(true), SHOW_DELAY_MS)
    const giveUp = setTimeout(() => {
      onUrlChange()
      setActive(0)
    }, MAX_VISIBLE_MS)
    return () => {
      clearTimeout(show)
      clearTimeout(giveUp)
      setVisible(false)
    }
  }, [busy, onUrlChange])

  return (
    <NavigationProgressContext.Provider value={{ begin }}>
      {children}
      <Suspense fallback={null}>
        <UrlWatcher onChange={onUrlChange} />
      </Suspense>
      <NavigationIndicator visible={visible} />
    </NavigationProgressContext.Provider>
  )
}

function UrlWatcher({ onChange }: { onChange: () => void }) {
  const pathname = usePathname()
  const search = useSearchParams().toString()
  useEffect(() => {
    onChange()
  }, [pathname, search, onChange])
  return null
}

function NavigationIndicator({ visible }: { visible: boolean }) {
  return (
    <div
      data-slot="navigation-progress"
      data-visible={visible || undefined}
      aria-hidden={!visible}
      className={cn(
        "pointer-events-none fixed inset-x-0 top-0 z-[100] transition-opacity duration-200 print:hidden",
        visible ? "opacity-100" : "opacity-0",
      )}
    >
      <div className="relative h-0.5 w-full overflow-hidden bg-primary/15">
        <div className="nav-progress-bar absolute inset-y-0 w-1/3 rounded-full bg-primary" />
      </div>
      {visible && (
        <div
          role="status"
          aria-live="polite"
          className="absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-xs font-medium text-popover-foreground shadow-md"
        >
          <Spinner className="size-3.5 text-primary" />
          Loading…
        </div>
      )}
    </div>
  )
}

/** Report a pending transition (e.g. `const [pending, start] = useTransition()`) to the global indicator. */
export function useNavigationPending(pending: boolean) {
  const ctx = useContext(NavigationProgressContext)
  useEffect(() => {
    if (!pending || !ctx) return
    return ctx.begin()
  }, [pending, ctx])
}
