/**
 * The burst for a good event (cheer.ts), in the theme colours and over in about a second.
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
const DOTS = 20

function funEnabled() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false
  try {
    return window.localStorage.getItem(STORE_KEY) !== "off"
  } catch {
    return true
  }
}

export function celebrate(kind: "dots" | "balloons") {
  if (!funEnabled()) return
  const layer = document.createElement("div")
  layer.className = "app-fx"
  layer.ariaHidden = "true"
  // The browser's top layer, above a dialog that is still closing.
  layer.popover = "manual"
  document.body.appendChild(layer)
  layer.showPopover?.()
  const flights = kind === "balloons" ? [...dots(layer, 0.3), ...balloons(layer)] : dots(layer, 0.35)
  void Promise.allSettled(flights).then(() => layer.remove())
}

function dots(layer: HTMLElement, height: number) {
  const x = window.innerWidth / 2
  const y = window.innerHeight * height
  return Array.from({ length: DOTS }, (_, i) => {
    const dot = document.createElement("i")
    const size = i % 4 === 0 ? 10 : i % 3 === 0 ? 6 : 8
    dot.className = "app-fx-dot"
    dot.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;--dot:${COLOURS[i % COLOURS.length]}`
    layer.appendChild(dot)
    const angle = (i / DOTS) * Math.PI * 2 + Math.random() * 0.4
    const dist = 60 + Math.random() * 70
    const dx = Math.cos(angle) * dist
    const dy = Math.sin(angle) * dist - 20
    return dot.animate(
      [
        { transform: "translate(0,0) scale(.4)", opacity: 1, easing: "cubic-bezier(.23,1,.32,1)" },
        { transform: `translate(${dx}px,${dy}px) scale(1)`, opacity: 1, offset: 0.4, easing: "ease-in" },
        { transform: `translate(${dx}px,${dy + 50}px) scale(.6)`, opacity: 0 },
      ],
      { duration: 1000, fill: "forwards" },
    ).finished
  })
}

function balloons(layer: HTMLElement) {
  return [-0.3, -0.14, 0.02, 0.16, 0.31].map((side, i) => {
    const balloon = document.createElement("i")
    balloon.className = "app-fx-balloon"
    balloon.style.cssText = `left:calc(50% + ${side * Math.min(window.innerWidth, 900)}px);top:78%;--dot:${COLOURS[i % 5]}`
    layer.appendChild(balloon)
    const rise = window.innerHeight * (0.42 + (i % 3) * 0.06)
    return balloon.animate(
      [
        { transform: "translate(0,0) scale(.6)", opacity: 0 },
        { transform: `translate(0,${-rise * 0.35}px) scale(1)`, opacity: 1, offset: 0.3 },
        { transform: `translate(${i % 2 ? 14 : -14}px,${-rise}px) scale(1)`, opacity: 0 },
      ],
      { duration: 1000 + (i % 3) * 60, fill: "both", easing: "cubic-bezier(.23,1,.32,1)" },
    ).finished
  })
}
