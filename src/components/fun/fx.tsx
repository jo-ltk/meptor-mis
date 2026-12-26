/**
 * The pearl-dot burst for a reached target (target-cheer.tsx), in the theme colour.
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
const DOTS = 24

function funEnabled() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false
  try {
    return window.localStorage.getItem(STORE_KEY) !== "off"
  } catch {
    return true
  }
}

/** A burst at a point of the screen. */
export function celebrate(x: number, y: number) {
  if (!funEnabled()) return
  const layer = document.createElement("div")
  layer.className = "app-fx"
  layer.ariaHidden = "true"
  document.body.appendChild(layer)
  const flights = Array.from({ length: DOTS }, (_, i) => {
    const dot = document.createElement("i")
    const size = i % 4 === 0 ? 11 : i % 3 === 0 ? 6 : 9
    dot.className = "app-fx-dot"
    dot.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;--dot:${COLOURS[i % COLOURS.length]}`
    layer.appendChild(dot)
    const angle = (i / DOTS) * Math.PI * 2 + Math.random() * 0.5
    const dist = 49 + Math.random() * 80
    const dx = Math.cos(angle) * dist
    const dy = Math.sin(angle) * dist - 23
    const fall = dy + 65 + Math.random() * 76
    return dot.animate(
      [
        { transform: "translate(0,0) scale(.4)", opacity: 1, offset: 0, easing: "cubic-bezier(.16,1,.3,1)" },
        { transform: `translate(${dx}px,${dy}px) scale(1)`, opacity: 1, offset: 0.35, easing: "cubic-bezier(.55,0,1,.45)" },
        { transform: `translate(${dx}px,${fall}px) scale(.6)`, opacity: 0, offset: 1 },
      ],
      { duration: 1100, fill: "forwards" },
    ).finished
  })
  void Promise.allSettled(flights).then(() => layer.remove())
}
