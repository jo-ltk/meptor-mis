"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"
import { CheckIcon, XIcon } from "lucide-react"
import { HoverLink } from "@/components/hover-link"
import { buttonVariants } from "@/components/ui/button"
import { closeTip, currentTip, neverAgain, onTip, tipsFor } from "@/lib/next-step-tip"
import { cn } from "@/lib/utils"

/**
 * The next step after a key action, mounted once in the dashboard layout. It stays through page changes until it is used or closed, and
 * lies under open popups: it is there when they close. The room it takes at the end of the page lets everything scroll clear of it.
 */
export function NextStepTip({ email }: { email: string }) {
  const tip = useSyncExternalStore(onTip, currentTip, () => null)
  const [drawn, setDrawn] = useState(tip)
  if (tip && tip !== drawn) setDrawn(tip)
  const pathname = usePathname()
  useEffect(() => tipsFor(email), [email])
  // Opening the page it leads to in some other way is the same step.
  useEffect(() => {
    if (currentTip()?.action.href === pathname) closeTip()
  }, [pathname])
  return (
    <div role="status" className={cn("shrink-0 print:hidden", tip && "h-32")}>
      {drawn && (
        <div
          key={`${drawn.flow}:${drawn.about}`}
          data-slot="next-step-tip"
          inert={!tip}
          onTransitionEnd={() => !currentTip() && setDrawn(null)}
          onKeyDown={(e) => e.key === "Escape" && closeTip()}
          className={cn(
            "fixed right-2 bottom-[calc(var(--app-tabs-h)+4rem)] z-15 flex w-[min(21rem,calc(100vw-1rem))] items-start gap-3 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-pop sm:right-4",
            "transition-[opacity,translate] duration-200 starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0",
            !tip && "opacity-0 duration-150",
          )}
        >
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-success-soft text-success">
            <CheckIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{drawn.done}</p>
            <p className="text-body-sm text-muted-foreground">{drawn.next}</p>
            <HoverLink href={drawn.action.href} className={buttonVariants({ size: "sm", className: "mt-3" })} onClick={() => closeTip()}>
              {drawn.action.label}
            </HoverLink>
            <button
              type="button"
              className="mt-2 block rounded-sm text-caption text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              onClick={neverAgain}
            >
              Don&apos;t show this tip again
            </button>
          </div>
          <button
            type="button"
            aria-label="Close tip"
            className={buttonVariants({ size: "icon-sm", variant: "ghost", className: "-mt-1 -mr-1 shrink-0" })}
            onClick={() => closeTip()}
          >
            <XIcon />
          </button>
        </div>
      )}
    </div>
  )
}
