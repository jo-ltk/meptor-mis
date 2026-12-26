"use client"

import { createContext, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { FloatingSlowNotice, LOADING_TIMEOUT_MS } from "@/components/loading-timeout"
import { onDemand, whenLoaded } from "@/lib/on-demand"
import { cn } from "@/lib/utils"

/** Only show the indicator when a navigation takes longer than this – fast clicks never flash it. */
export const SHOW_DELAY_MS = 150
/** After the retry notice has been up this long the click is forgotten (e.g. a navigation that was cancelled). */
const FORGET_MS = 60_000

const files = onDemand(() => import("@/lib/download"))
/** Links to a file this app makes itself. An original import file and a receipt are opened by the browser: they may live on another server. */
const OWN_FILE = /^\/api\/(exports\/|template$|imports\/[^/]+\/rejected$|business-development\/.+\/pdf$)/

type Ctx = { begin: () => () => void }
const NavigationProgressContext = createContext<Ctx | null>(null)

/**
 * Global "something is loading" feedback for the signed-in app.
 * - Any click on an internal link starts it; it ends when the URL changes.
 * - Components that navigate with router.push inside useTransition call `useNavigationPending(pending)`.
 * - A link to a file is no navigation: the address never changes, so it is downloaded with its own messages (lib/download.ts).
 * The clicked link itself is marked at once (`data-navigating`, globals.css); the thin bar at the top appears only after SHOW_DELAY_MS.
 */
export function NavigationProgressProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState(0)
  const [visible, setVisible] = useState(false)
  // Where the last click was going, once the wait is too long. The old page is still on screen then, with no placeholder to say so.
  const [slowTarget, setSlowTarget] = useState<string | null>(null)
  const linkPending = useRef<string | null>(null)
  const clicked = useRef<Element | null>(null)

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
      if (!a || (a.target && a.target !== "_self")) return
      const url = new URL(a.href, location.href)
      if (url.origin !== location.origin) return
      if (OWN_FILE.test(url.pathname)) {
        e.preventDefault()
        whenLoaded(files, () => void files.now!.downloadFile(url.href))
      }
      if (a.hasAttribute("download") || url.pathname.startsWith("/api/")) return
      // Same page (or only a #hash change): nothing will load.
      if (url.pathname === location.pathname && url.search === location.search) return
      clicked.current?.removeAttribute("data-navigating")
      clicked.current = a
      a.setAttribute("data-navigating", "")
      const waiting = linkPending.current
      // A second click goes to the newer page.
      linkPending.current = url.href
      if (!waiting) endLink.current = begin()
    }
    // Capture phase: next/link calls preventDefault() in its own (bubbling) handler, which runs first otherwise.
    document.addEventListener("click", onClick, true)
    return () => document.removeEventListener("click", onClick, true)
  }, [begin])

  const onUrlChange = useCallback(() => {
    linkPending.current = null
    clicked.current?.removeAttribute("data-navigating")
    clicked.current = null
    endLink.current?.()
    endLink.current = null
  }, [])

  // Back/forward: the URL changes immediately, so there is nothing to show.
  useEffect(() => {
    window.addEventListener("popstate", onUrlChange)
    return () => window.removeEventListener("popstate", onUrlChange)
  }, [onUrlChange])

  // Debounce showing; hide immediately when idle; offer a retry when it takes too long.
  const busy = active > 0
  useEffect(() => {
    if (!busy) return
    const show = setTimeout(() => setVisible(true), SHOW_DELAY_MS)
    const slow = setTimeout(() => setSlowTarget(linkPending.current ?? location.href), LOADING_TIMEOUT_MS)
    const giveUp = setTimeout(() => {
      onUrlChange()
      setActive(0)
    }, FORGET_MS)
    return () => {
      clearTimeout(show)
      clearTimeout(slow)
      clearTimeout(giveUp)
      setSlowTarget(null)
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
      {/* A full page load, not another client navigation: that one would wait behind the request that is stuck. */}
      {slowTarget && <FloatingSlowNotice onRetry={() => window.location.assign(slowTarget)} />}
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
      {/* Thin bar only (GitHub/Vercel style); page content shows its own skeletons underneath. */}
      <div className="relative h-[3px] w-full overflow-hidden bg-primary/10">
        <div className="nav-progress-bar absolute inset-y-0 w-1/3 rounded-full bg-primary shadow-[0_0_8px_var(--color-primary)]" />
      </div>
      {visible && (
        <div role="status" aria-live="polite" className="sr-only">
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
