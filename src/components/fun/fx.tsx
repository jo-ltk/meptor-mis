"use client"

import { useEffect, useRef } from "react"

/**
 * Small, optional moments of delight inside the app: the landing page's pearl-dot burst, in Meptor teal, aqua and gold.
 * It fires on every success toast, on elements marked `data-burst`, and when code calls `celebrate()`.
 * Nothing runs when the user prefers reduced motion or has switched "Fun effects" off (stored in this browser only).
 */

const STORE_KEY = "meptor.fun"
// Derived from the active brand colour (--primary), so the burst follows a custom theme in light and dark mode.
const COLOURS = [
  "var(--primary)",
  "color-mix(in srgb, var(--primary) 55%, white)",
  "color-mix(in srgb, var(--primary) 80%, black)",
  "color-mix(in srgb, var(--primary) 30%, white)",
  "color-mix(in srgb, var(--primary) 70%, white)",
  "color-mix(in srgb, var(--primary) 45%, black)",
]
const DOTS = 12

type Burst = (x: number, y: number, big?: boolean) => void
let fire: Burst | null = null

export function funEnabled() {
  if (typeof window === "undefined") return false
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false
  try {
    return window.localStorage.getItem(STORE_KEY) !== "off"
  } catch {
    return true
  }
}

export function setFunEnabled(on: boolean) {
  try {
    window.localStorage.setItem(STORE_KEY, on ? "on" : "off")
  } catch {
    /* private mode: the choice simply is not remembered */
  }
}

/** A burst at a point (defaults to the middle of the screen). `big` sprays further, for milestones. */
export function celebrate(x?: number, y?: number, big = false) {
  if (!fire || !funEnabled()) return
  fire(x ?? window.innerWidth / 2, y ?? window.innerHeight / 3, big)
}

/** A burst from the middle of an element. */
export function celebrateAt(el: Element | null, big = false) {
  if (!el) return
  const r = el.getBoundingClientRect()
  celebrate(r.left + r.width / 2, r.top + r.height / 2, big)
}

function spray(layer: HTMLElement): Burst {
  return (x, y, big = false) => {
    const k = big ? 1.9 : 1
    const n = big ? DOTS * 2 : DOTS
    for (let i = 0; i < n; i += 1) {
      const dot = document.createElement("i")
      const size = i % 4 === 0 ? 11 : i % 3 === 0 ? 6 : 9
      dot.className = "app-fx-dot"
      dot.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;--dot:${COLOURS[i % COLOURS.length]}`
      layer.appendChild(dot)
      const angle = (i / n) * Math.PI * 2 + Math.random() * 0.5
      const dist = (26 + Math.random() * 42) * k
      const dx = Math.cos(angle) * dist
      const dy = Math.sin(angle) * dist - 12 * k
      const fall = dy + (34 + Math.random() * 40) * k
      dot
        .animate(
          [
            { transform: "translate(0,0) scale(.4)", opacity: 1, offset: 0, easing: "cubic-bezier(.16,1,.3,1)" },
            { transform: `translate(${dx}px,${dy}px) scale(1)`, opacity: 1, offset: 0.35, easing: "cubic-bezier(.55,0,1,.45)" },
            { transform: `translate(${dx}px,${fall}px) scale(.6)`, opacity: 0, offset: 1 },
          ],
          { duration: 1100 },
        )
        .finished.catch(() => undefined)
        .finally(() => dot.remove())
    }
  }
}

/** Mount once (dashboard layout): the fixed dot layer plus the listeners that trigger it. */
export function FunFx() {
  const layer = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = layer.current
    if (!el) return
    fire = spray(el)

    // Success toasts: a burst from the toast's icon as it slides in.
    const seen = new WeakSet<Element>()
    // Only newly added nodes are looked at, so busy pages (charts, tables) cost next to nothing.
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        r.addedNodes.forEach((n) => {
          if (!(n instanceof Element)) return
          const toasts = n.matches("[data-sonner-toast]") ? [n] : Array.from(n.querySelectorAll("[data-sonner-toast]"))
          for (const t of toasts) {
            if (seen.has(t) || t.getAttribute("data-type") !== "success") continue
            seen.add(t)
            window.setTimeout(() => celebrateAt(t.querySelector("[data-icon]") ?? t), 260)
          }
        })
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })

    // Anything marked data-burst sprays dots where it is pressed.
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const target = (e.target as Element | null)?.closest("[data-burst]")
      if (target) celebrate(e.clientX, e.clientY, target.getAttribute("data-burst") === "big")
    }
    document.addEventListener("pointerdown", onDown)

    return () => {
      observer.disconnect()
      document.removeEventListener("pointerdown", onDown)
      fire = null
    }
  }, [])

  return <div ref={layer} aria-hidden className="app-fx" />
}
