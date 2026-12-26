"use client"

import { useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react"
import { notLoaded, whenLoaded, type OnDemand } from "@/lib/on-demand"

type How = "" | "pointer" | "focus" | "open"

/**
 * For a dropdown or menu that stays a plain button until somebody reaches for it and its code is there: a list of 50 records holds 150 of
 * them, and setting all of them up held the page back. `reached` says how it was reached; `button` goes on the plain button.
 */
export function useReached(code: OnDemand<unknown>) {
  const [reached, setReached] = useState<How>("")
  const pressed = useRef(false)
  const reach = (at: HTMLElement, open = false) => {
    if (open) pressed.current = true
    const late = !code.now
    const show = () => {
      const has = document.activeElement
      // A press counts, also when the code arrives after it, but not once the user has moved on to something else.
      // Safari gives the focus to what is around a pressed button, not to the button.
      if (pressed.current && (!late || !has || has.contains(at))) setReached("open")
      else setReached(has === at ? "focus" : "pointer")
    }
    // Only a press deserves a message when the code does not come.
    whenLoaded(code, show, open ? notLoaded : () => {})
  }
  return {
    reached,
    button: {
      // A mouse is over it before it is pressed. A finger is not: its press opens the list itself (onClick).
      onPointerEnter: (e: PointerEvent<HTMLElement>) => e.pointerType === "mouse" && reach(e.currentTarget),
      // A click needs the same button at its start and its end, and this one may be replaced in between.
      onPointerDown: (e: PointerEvent<HTMLElement>) => e.pointerType === "mouse" && e.button === 0 && reach(e.currentTarget, true),
      // From the keyboard only: a press gives focus too, and must not lose the button under it.
      onFocus: (e: FocusEvent<HTMLElement>) => e.currentTarget.matches(":focus-visible") && reach(e.currentTarget),
      onClick: (e: MouseEvent<HTMLElement>) => reach(e.currentTarget, true),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
        e.preventDefault()
        reach(e.currentTarget, true)
      },
    },
  }
}
