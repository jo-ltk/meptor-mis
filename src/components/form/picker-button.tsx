"use client"

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { CalendarIcon } from "lucide-react"
import { whenLoaded, type OnDemand } from "@/lib/on-demand"

/**
 * The calendar button of a date box and its popup. The popup is a native popover next to the box: it paints above every dialog and is
 * never cut off by one, and because it stays inside the dialog's own element, picking a date does not count as a press outside it.
 */
export function PickerButton({
  label,
  popupLabel,
  anchor,
  disabled,
  code,
  children,
}: {
  label: string
  popupLabel: string
  /** The box the popup is placed under. */
  anchor: RefObject<HTMLElement | null>
  disabled?: boolean
  /** What the popup needs, loaded when the button is reached. */
  code?: OnDemand<unknown>
  /** Drawn only while open. `close` also returns focus to the button. */
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={button}
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerEnter={() => void code?.load().catch(() => {})}
        onFocus={() => void code?.load().catch(() => {})}
        onClick={() => (code ? whenLoaded(code, () => setOpen((o) => !o)) : setOpen((o) => !o))}
        className="absolute end-1 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/45"
      >
        <CalendarIcon aria-hidden className="size-4" />
      </button>
      {open && (
        <PickerPopup label={popupLabel} anchor={anchor} button={button} onClose={() => setOpen(false)}>
          {children}
        </PickerPopup>
      )}
    </>
  )
}

function PickerPopup({
  label,
  anchor,
  button,
  onClose,
  children,
}: {
  label: string
  anchor: RefObject<HTMLElement | null>
  button: RefObject<HTMLButtonElement | null>
  onClose: () => void
  children: (close: () => void) => ReactNode
}) {
  const popup = useRef<HTMLDivElement>(null)
  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })
  // Closing from inside gives focus back to the button; an effect does it, after the picked value was drawn.
  const [closing, setClosing] = useState(false)
  useEffect(() => {
    if (!closing) return
    button.current?.focus()
    latestClose.current()
  }, [closing, button])

  useEffect(() => {
    const el = popup.current
    if (!el) return
    const place = () => {
      const box = (anchor.current ?? button.current)?.getBoundingClientRect()
      if (!box) return
      const { offsetWidth: w, offsetHeight: h } = el
      const below = box.bottom + 6
      const top = below + h <= window.innerHeight - 8 ? below : box.top - h - 6
      el.style.top = `${Math.max(8, top)}px`
      el.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - w - 8))}px`
    }
    el.showPopover?.()
    place()
    const start =
      el.querySelector<HTMLElement>("[data-autofocus]") ??
      el.querySelector<HTMLElement>("[data-selected='true'] button") ??
      el.querySelector<HTMLElement>("[data-today='true'] button:not(:disabled)") ??
      el.querySelector<HTMLElement>("button:not(:disabled)")
    start?.focus()
    const scrolled = (e: Event) => {
      if (!(e.target instanceof Node && el.contains(e.target))) place()
    }
    const pressed = (e: PointerEvent) => {
      const at = e.target as Node
      if (!el.contains(at) && !button.current?.contains(at)) latestClose.current()
    }
    window.addEventListener("scroll", scrolled, true)
    window.addEventListener("resize", place)
    document.addEventListener("pointerdown", pressed, true)
    return () => {
      window.removeEventListener("scroll", scrolled, true)
      window.removeEventListener("resize", place)
      document.removeEventListener("pointerdown", pressed, true)
    }
  }, [anchor, button])

  return (
    <div
      ref={popup}
      // Manual, with its own outside press above: "auto" would close on the press that is meant to toggle the button.
      popover="manual"
      role="dialog"
      aria-label={label}
      // Escape closes the calendar only, not the dialog around it.
      onKeyDown={(e) => {
        if (e.key !== "Escape") return
        e.preventDefault()
        e.stopPropagation()
        setClosing(true)
      }}
      onBlur={(e) => {
        const to = e.relatedTarget
        if (to instanceof Node && !e.currentTarget.contains(to) && !button.current?.contains(to)) onClose()
      }}
      className="fixed inset-auto m-0 w-max max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-pop"
    >
      {children(() => setClosing(true))}
    </div>
  )
}
