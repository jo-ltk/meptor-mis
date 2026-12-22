"use client"

import { useEffect, type RefObject } from "react"

/**
 * Text typed before React has loaded stays visible in a controlled input, but no change event reaches the form: the page
 * shows it while the form still holds the old value (Branding kept "All changes saved" and never enabled Save). On mount,
 * replay such text as normal typing so the owner of the value hears about it.
 */
export function useAdoptTypedValue(ref: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, value: unknown) {
  useEffect(() => {
    const el = ref.current
    if (!el || value === undefined || value === null) return
    const known = String(value)
    const typed = el.value
    if (typed === known) return
    // Through the element's own setter first, so React's change tracking sees known -> typed as a change.
    el.value = known
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, typed)
    el.dispatchEvent(new Event("input", { bubbles: true }))
    // Mount only: afterwards every keystroke arrives as an event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
