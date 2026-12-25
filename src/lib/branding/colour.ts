/** Pure colour maths for organisation branding. No dependencies; safe on server and client. */

export type Rgb = [number, number, number]

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i

export function isHex(value: string): boolean {
  return HEX.test(value.trim())
}

/** "#ABC" / "abc" / "#AABBCC" → "#aabbcc". Returns null when the value is not a HEX colour. */
export function normaliseHex(value: string): string | null {
  const m = HEX.exec(value.trim())
  if (!m) return null
  let h = (m[1] ?? "").toLowerCase()
  if (h.length === 3)
    h = h
      .split("")
      .map((c) => c + c)
      .join("")
  return `#${h}`
}

export function hexToRgb(hex: string): Rgb {
  const n = normaliseHex(hex) ?? "#000000"
  return [parseInt(n.slice(1, 3), 16), parseInt(n.slice(3, 5), 16), parseInt(n.slice(5, 7), 16)]
}

export function rgbToHex([r, g, b]: Rgb): string {
  const c = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0")
  return `#${c(r)}${c(g)}${c(b)}`
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const [r, g, b] = hexToRgb(hex)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast ratio, 1–21. */
export function contrast(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** `t` of the way from `a` to `b` (0 = a, 1 = b). */
export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a)
  const [br, bg, bb] = hexToRgb(b)
  return rgbToHex([ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t])
}

export const WHITE = "#ffffff"
export const INK = "#0c2328"

/** Whichever of white / dark ink reads better on `bg`. */
export function readableOn(bg: string): string {
  return contrast(bg, WHITE) >= contrast(bg, INK) ? WHITE : INK
}

/** Moves `fg` toward black or white (whichever direction gains contrast) until it reaches `min` against `bg`. */
export function ensureContrast(fg: string, bg: string, min = 4.5): string {
  if (contrast(fg, bg) >= min) return fg
  const target = luminance(bg) > 0.5 ? "#000000" : WHITE
  for (let i = 1; i <= 20; i++) {
    const next = mix(fg, target, i / 20)
    if (contrast(next, bg) >= min) return next
  }
  return target
}

/**
 * The nearest shade of `colour` that works as a button: its text reaches 4.5:1 in white or dark ink, and the button itself does not
 * vanish on a white page. Most colours come back unchanged.
 */
export function buttonShade(colour: string): string {
  const visible = ensureContrast(colour, WHITE, 1.25)
  return contrast(visible, readableOn(visible)) >= 4.5 ? visible : ensureContrast(visible, WHITE, 4.5)
}

/** WCAG level of a text/background pair, for display in the editor. */
export function contrastLevel(fg: string, bg: string): "AAA" | "AA" | "Low" {
  const c = contrast(fg, bg)
  return c >= 7 ? "AAA" : c >= 4.5 ? "AA" : "Low"
}
