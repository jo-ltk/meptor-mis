"use client"

import { useEffect, useRef, useState } from "react"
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

/**
 * One close press closes the dialog even with a dropdown/menu open inside it. The popup would otherwise take the
 * first Escape or X press for itself and leave the sheet behind it, so staff had to close twice. A date calendar
 * (role="dialog") is left alone: Escape there still closes only the calendar.
 */
export function useOnePressClose(open: boolean, element: HTMLElement | null, onRequestClose: () => void) {
  const close = useRef(onRequestClose)
  useEffect(() => {
    close.current = onRequestClose
  })
  useEffect(() => {
    if (!open || !element) return
    let pressedAt = 0
    const popup = () => document.querySelector('[role="listbox"], [role="menu"]')
    // ui-sdk dismisses a select/menu on pointerdown in a window-capture listener, which runs before this
    // document-capture one: by the time an X press reaches here the listbox is already gone and the click that
    // follows is swallowed, so only the dropdown closed. Track whether a popup is open instead of asking the
    // DOM during the press; the observer callback is a microtask, so this still reads open mid-press.
    let popupOpen = !!popup()
    const watch = new MutationObserver((records) => {
      const touched = records.some(
        (r) =>
          r.type === "attributes" ||
          [...r.addedNodes, ...r.removedNodes].some(
            (n) => n instanceof Element && (n.matches('[role="listbox"], [role="menu"]') || n.querySelector('[role="listbox"], [role="menu"]')),
          ),
      )
      if (touched) popupOpen = !!popup()
    })
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role"] })
    const ask = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
      // If the owner keeps the sheet (unsaved typing), the dropdown must not stay open behind the confirm.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return
      const list = popup()
      const at = e.target as Node
      if ((list && (element.contains(at) || list.contains(at))) || (popupOpen && element.contains(at))) ask(e)
    }
    const press = (e: Event) => {
      const at = e.target as Element
      const button = at.closest?.('button[aria-label="Close"], button[data-one-press-close]')
      if (!button || !element.contains(button) || !(popupOpen || popup())) return
      if (e.type === "click" && Date.now() - pressedAt < 500) {
        // The click that follows the pointer press we already handled.
        e.preventDefault()
        e.stopPropagation()
        return
      }
      pressedAt = Date.now()
      ask(e)
    }
    document.addEventListener("keydown", key, true)
    document.addEventListener("pointerdown", press, true)
    document.addEventListener("click", press, true)
    return () => {
      watch.disconnect()
      document.removeEventListener("keydown", key, true)
      document.removeEventListener("pointerdown", press, true)
      document.removeEventListener("click", press, true)
    }
  }, [open, element])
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
  useOnePressClose(open, element, onRequestClose)
  useEffect(() => {
    if (element && (!document.activeElement || document.activeElement === document.body)) element.focus({ preventScroll: true })
  }, [element, scrollKey])
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onRequestClose()}>
      <DialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:pointer-events-none data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
      <DialogContent
        ref={setElement}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop sm:max-h-[min(860px,calc(100dvh-2rem))]",
          "transition-[opacity,scale] duration-200 data-ending-style:pointer-events-none data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none",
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
