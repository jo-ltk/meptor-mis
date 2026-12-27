"use client"

import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import dynamic from "next/dynamic"
import { usePathname } from "next/navigation"
import { SparklesIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { currentTip, onTip } from "@/lib/next-step-tip"
import { offersTour, onTourSeen, onTourStart, rememberTour, tourSeen } from "@/lib/tour"

const TourOverlay = dynamic(() => import("./tour-overlay"), { ssr: false })

/**
 * Offers the guided tour once on the start page, in a small card that blocks nothing, and runs it when asked for (also from the account
 * menus). Its code is loaded when it starts.
 */
export function Tour({ email }: { email: string }) {
  const pathname = usePathname()
  const [running, setRunning] = useState(false)
  const seen = useSyncExternalStore(
    onTourSeen,
    () => tourSeen(email),
    () => true,
  )
  // One card at a time: the next step after a save comes first.
  const tip = useSyncExternalStore(onTip, currentTip, () => null)
  // The menu it was picked from closes and gives the focus back first.
  useEffect(() => onTourStart(() => void setTimeout(() => setRunning(true), 150)), [])
  const close = useCallback(() => {
    setRunning(false)
    rememberTour(email)
  }, [email])
  if (running) return <TourOverlay onClose={close} />
  if (seen || tip || !offersTour(pathname)) return null
  return (
    <aside
      aria-label="Guided tour"
      className="fixed right-2 bottom-[calc(env(safe-area-inset-bottom,0px)+4rem)] z-15 flex w-[min(21rem,calc(100vw-1rem))] items-start gap-3 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-pop transition-[opacity,translate] sm:right-4 starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0 print:hidden"
    >
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-primary">
        <SparklesIcon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">New here?</p>
        <p className="text-body-sm text-muted-foreground">See the main buttons in half a minute.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" className="max-sm:h-11" onClick={() => setRunning(true)}>
            Show me around
          </Button>
          <Button size="sm" variant="ghost" className="max-sm:h-11" onClick={() => rememberTour(email)}>
            No, thanks
          </Button>
        </div>
      </div>
    </aside>
  )
}
