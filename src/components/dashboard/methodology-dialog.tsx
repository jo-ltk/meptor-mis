"use client"

import { useRef } from "react"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import { FOCUS } from "@/components/sdk/styles"
import type { Reached } from "@/components/ui/on-reach"
import { cn } from "@/lib/utils"

/** The open side of MethodologyDialog, loaded when its button is reached. */
export default function OpenedMethodology({
  items,
  note,
  description = "Every figure on the dashboard is computed from your imported CRM and income data for the selected period.",
  trigger,
  startOpen,
}: Reached & {
  items: { term: string; definition: React.ReactNode }[]
  note?: React.ReactNode
  description?: React.ReactNode
}) {
  // A dialog that is open from the start does not know which button opened it.
  const button = useRef<HTMLButtonElement>(null)
  return (
    <Dialog defaultOpen={startOpen}>
      <DialogTrigger {...trigger} ref={button} />
      <DialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:pointer-events-none data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
      <DialogContent
        finalFocus={() => button.current}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[min(640px,calc(100dvh-2rem))] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop",
          "transition-[opacity,scale] duration-200 data-ending-style:pointer-events-none data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none",
        )}
      >
        <div className="border-b border-border px-6 pt-5 pb-4">
          <DialogTitle className="text-section-title">How these figures are calculated</DialogTitle>
          <DialogDescription className="mt-1 text-body-sm text-muted-foreground">{description}</DialogDescription>
        </div>
        <dl className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {items.map((i) => (
            <div key={i.term}>
              <dt className="text-label text-foreground">{i.term}</dt>
              <dd className="mt-0.5 text-body-sm text-muted-foreground">{i.definition}</dd>
            </div>
          ))}
          {note && <div className="rounded-lg bg-muted p-3 text-body-sm text-muted-foreground">{note}</div>}
        </dl>
        <div className="flex justify-end border-t border-border px-6 py-4">
          <DialogClose
            className={cn(
              "inline-flex h-9 items-center rounded-full bg-primary px-4 text-label text-primary-foreground transition-colors hover:bg-primary-strong",
              FOCUS,
            )}
          >
            Close
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}
