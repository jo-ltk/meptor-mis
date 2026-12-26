"use client"

import { useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react"
import { whenLoaded, type OnDemand } from "@/lib/on-demand"

type How = "" | "pointer" | "focus" | "open"

/**
 * For a dropdown or menu that stays a plain button until somebody reaches for it and its code is there: a list of 50 records holds 150 of
 * them, and setting all of them up held the page back. `reached` says how it was reached; `button` goes on the plain button.
 */
export function useReached(code: OnDemand<unknown>) {
  const [reached, setReached] = useState<How>("")
  const how = useRef<How>("")
  const reach = (next: How) => {
    // A press counts, also when the code arrives after it.
    if (how.current !== "open") how.current = next
    whenLoaded(code, () => setReached(how.current))
  }
  return {
    reached,
    button: {
      // A mouse is over it before it is pressed. A finger is not: its press opens the list itself (onClick).
      onPointerEnter: (e: PointerEvent) => e.pointerType === "mouse" && reach("pointer"),
      // A click needs the same button at its start and its end, and this one may be replaced in between.
      onPointerDown: (e: PointerEvent) => e.pointerType === "mouse" && e.button === 0 && reach("open"),
      // From the keyboard only: a press gives focus too, and must not lose the button under it.
      onFocus: (e: FocusEvent) => e.currentTarget.matches(":focus-visible") && reach("focus"),
      onClick: () => reach("open"),
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
        e.preventDefault()
        reach("open")
      },
    },
  }
}
