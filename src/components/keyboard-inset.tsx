"use client"

import { useEffect } from "react"

/** --kb: how much of the bottom of the screen the phone's keyboard covers. Sheets sit above it, so their Save button stays in view. */
export function KeyboardInset() {
  useEffect(() => {
    const view = window.visualViewport
    if (!view || !matchMedia("(pointer: coarse)").matches) return
    const root = document.documentElement
    const update = () => {
      const covered = view.scale > 1.01 ? 0 : Math.round(window.innerHeight - view.height - view.offsetTop)
      if (covered > 80) root.style.setProperty("--kb", `${covered}px`)
      else root.style.removeProperty("--kb")
    }
    view.addEventListener("resize", update)
    view.addEventListener("scroll", update)
    return () => {
      view.removeEventListener("resize", update)
      view.removeEventListener("scroll", update)
    }
  }, [])
  return null
}
