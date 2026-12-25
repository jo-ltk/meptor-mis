"use client"

import { useEffect, useState } from "react"
import { XIcon } from "lucide-react"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog"
import { FOCUS } from "@/components/sdk/styles"
import { PortalContainerContext } from "@/components/ui/portal-container"
import { cn } from "@/lib/utils"

const WIDTH = {
  sm: "sm:w-[min(480px,calc(100vw-2rem))]",
  md: "sm:w-[min(640px,calc(100vw-2rem))]",
  lg: "sm:w-[min(820px,calc(100vw-2rem))]",
  xl: "sm:w-[min(1180px,calc(100vw-2rem))]",
}

/** The centred popup every record view, editor and quick action opens in: fixed header, scrolling body, optional fixed footer. */
export function RecordDialog({
  open,
  onRequestClose,
  title,
  description,
  leading,
  toolbar,
  footer,
  size = "lg",
  scrollKey,
  children,
}: {
  open: boolean
  /** The X, Escape and a press outside. The owner decides whether to close (unsaved typing). */
  onRequestClose: () => void
  title: React.ReactNode
  description?: React.ReactNode
  leading?: React.ReactNode
  /** Actions under the title that stay in view while the body scrolls. */
  toolbar?: React.ReactNode
  footer?: React.ReactNode
  size?: keyof typeof WIDTH
  /** A new key opens the body scrolled to the top. */
  scrollKey?: string
  children: React.ReactNode
}) {
  // Menus and pickers must open inside the dialog: outside it they sit under the top layer and a pick counts as a press outside.
  const [element, setElement] = useState<HTMLElement | null>(null)
  // A saved form takes its focused button with it. Without focus inside the dialog, Escape and Tab would no longer reach it.
  useEffect(() => {
    if (element && (!document.activeElement || document.activeElement === document.body)) element.focus({ preventScroll: true })
  }, [element, scrollKey])
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onRequestClose()}>
      <DialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
      <DialogContent
        ref={setElement}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop sm:max-h-[min(860px,calc(100dvh-2rem))]",
          "transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none",
          WIDTH[size],
        )}
      >
        <PortalContainerContext.Provider value={element}>
          <header className="border-b border-border px-5 pt-5 pb-4 sm:px-6">
            <div className="flex items-start gap-3">
              {leading}
              <div className="min-w-0 flex-1">
                <DialogTitle className="text-section-title [overflow-wrap:anywhere]">{title}</DialogTitle>
                {description && (
                  <DialogDescription render={<div />} className="mt-1 text-body-sm text-muted-foreground">
                    {description}
                  </DialogDescription>
                )}
              </div>
              <DialogClose
                aria-label="Close"
                className={cn(
                  "-mt-1 -mr-1 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:size-9",
                  FOCUS,
                )}
              >
                <XIcon aria-hidden className="size-4" />
              </DialogClose>
            </div>
            {toolbar && <div className="mt-4">{toolbar}</div>}
          </header>
          <div key={scrollKey} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 text-sm sm:px-6">
            {children}
          </div>
          {footer && <footer className="border-t border-border px-5 py-3 sm:px-6">{footer}</footer>}
        </PortalContainerContext.Provider>
      </DialogContent>
    </Dialog>
  )
}
