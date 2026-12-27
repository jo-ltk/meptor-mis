"use client"

import { useRef } from "react"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import { BACKDROP, DIALOG } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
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
      <DialogBackdrop className={BACKDROP} />
      <DialogContent
        finalFocus={() => button.current}
        className={cn(DIALOG, "flex flex-col p-0 sm:max-h-[min(640px,calc(100dvh-2rem))] sm:w-[560px]")}
      >
        <div className="px-4 pt-5 pb-3 sm:px-6">
          <DialogTitle className="text-section-title">How these figures are calculated</DialogTitle>
          <DialogDescription className="mt-1 text-body-sm text-muted-foreground">{description}</DialogDescription>
        </div>
        <dl className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-5 sm:px-6">
          {items.map((i) => (
            <div key={i.term}>
              <dt className="text-label text-foreground">{i.term}</dt>
              <dd className="mt-0.5 text-body-sm text-muted-foreground">{i.definition}</dd>
            </div>
          ))}
          {note && <div className="rounded-lg bg-muted p-3 text-body-sm text-muted-foreground">{note}</div>}
        </dl>
        <div className="flex justify-end border-t border-border px-4 py-3 max-sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
          <DialogClose className={buttonVariants({ variant: "outline" })}>Close</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}
