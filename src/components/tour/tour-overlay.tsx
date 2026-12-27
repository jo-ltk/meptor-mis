"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog"
import { Button } from "@/components/ui/button"
import { cardAt, holeFor, TOUR_STEPS, veilPath, type Box, type TourStep } from "@/lib/tour"

const find = (step: TourStep) => {
  for (const selector of step.target)
    for (const el of document.querySelectorAll<HTMLElement>(selector)) if (el.offsetWidth && el.offsetHeight) return el
  return null
}

type Place = { hole: Box; width: number; height: number; card: { left: number; top: number } }

/**
 * The guided tour: everything is blurred but one part of the page, with a blinking "Click here" on it. A press there, or Next, goes on.
 * The press is not passed to the page, so nobody opens or changes anything by looking around.
 */
export default function TourOverlay({ onClose }: { onClose: () => void }) {
  const [steps] = useState(() => TOUR_STEPS.filter(find))
  const [at, setAt] = useState(0)
  const [place, setPlace] = useState<Place | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const step = steps[at]
  const last = at === steps.length - 1

  const measure = useCallback(() => {
    const el = step && find(step)
    if (!el) return
    const width = window.innerWidth
    const height = window.innerHeight
    const hole = holeFor(el.getBoundingClientRect(), width, height)
    const box = card.current?.getBoundingClientRect()
    setPlace({ hole, width, height, card: cardAt(hole, { w: box?.width || 320, h: box?.height || 200 }, width, height) })
  }, [step])
  useLayoutEffect(() => {
    if (!step) return onClose()
    const el = find(step)
    // The bar and the menu do not scroll with the page.
    if (el && !el.closest("header, [data-slot=sidebar-inner]")) el.scrollIntoView({ block: "center" })
    measure()
    next.current?.focus()
  }, [step, measure, onClose])
  useEffect(() => {
    window.addEventListener("resize", measure)
    window.addEventListener("scroll", measure, true)
    return () => {
      window.removeEventListener("resize", measure)
      window.removeEventListener("scroll", measure, true)
    }
  }, [measure])

  if (!step) return null
  const go = () => (last ? onClose() : setAt(at + 1))
  const { hole } = place ?? {}
  const tagBelow = !!hole && hole.y + hole.h + 40 < (place?.height ?? 0)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* globals.css paints every dialog white; this one is the whole screen, with the page showing through. */}
      <DialogContent className="fixed inset-0 z-[70] m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden border-0! bg-transparent! p-0 text-foreground shadow-none! outline-none">
        <div
          aria-hidden
          className="absolute inset-0 bg-scrim backdrop-blur-[3px]"
          style={place ? { clipPath: veilPath(place.hole, place.width, place.height) } : undefined}
        />
        {hole && (
          <>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Click here: ${step.title}`}
              onClick={go}
              className="tour-ring absolute cursor-pointer rounded-[1.125rem] outline-none"
              style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }}
            />
            <span
              aria-hidden
              className="tour-blink pointer-events-none absolute rounded-full bg-primary px-3 py-1 text-caption font-medium whitespace-nowrap text-primary-foreground shadow-pop"
              style={{
                left: Math.min(Math.max(hole.x + hole.w / 2 - 40, 8), (place?.width ?? 0) - 96),
                top: tagBelow ? hole.y + hole.h + 8 : Math.max(hole.y - 34, hole.h > 200 ? hole.y + 8 : 4),
              }}
            >
              Click here
            </span>
          </>
        )}
        <div
          ref={card}
          className="absolute grid w-80 max-w-[calc(100vw-1.5rem)] gap-1 rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-pop transition-[left,top] duration-200 motion-reduce:transition-none"
          style={place ? place.card : { left: 12, top: 12, visibility: "hidden" }}
        >
          <p className="text-caption text-muted-foreground tabular-nums">
            {at + 1} of {steps.length}
          </p>
          <DialogTitle className="text-card-title">{step.title}</DialogTitle>
          <DialogDescription className="text-body-sm text-muted-foreground">{step.text}</DialogDescription>
          <div className="mt-3 flex items-center gap-2">
            <Button variant="ghost" size="sm" className="-ml-2 max-sm:h-11" onClick={onClose}>
              Skip
            </Button>
            {at > 0 && (
              <Button variant="outline" size="sm" className="ml-auto max-sm:h-11" onClick={() => setAt(at - 1)}>
                Back
              </Button>
            )}
            <Button ref={next} size="sm" className={at > 0 ? "max-sm:h-11" : "ml-auto max-sm:h-11"} onClick={go}>
              {last ? "Done" : "Next"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
