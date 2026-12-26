"use client"

import { useState, type KeyboardEvent, type FocusEvent, type PointerEvent } from "react"

/**
 * For a dropdown or menu that stays a plain button until somebody reaches for it: a list of 50 records holds 150 of them, and setting all
 * of them up held the page back. `reached` says how it was reached; `button` goes on the plain button.
 */
export function useReached() {
  const [reached, setReached] = useState<"" | "pointer" | "focus" | "open">("")
  return {
    reached,
    button: {
      // A mouse is over it before it is pressed. A finger is not: its press opens the list itself (onClick).
      onPointerEnter: (e: PointerEvent) => e.pointerType === "mouse" && setReached("pointer"),
      // From the keyboard only: a press gives focus too, and must not lose the button under it.
      onFocus: (e: FocusEvent) => e.currentTarget.matches(":focus-visible") && setReached("focus"),
      onClick: () => setReached("open"),
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
        e.preventDefault()
        setReached("open")
      },
    },
  }
}
