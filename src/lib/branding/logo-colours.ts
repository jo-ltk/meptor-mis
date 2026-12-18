/**
 * Brand colours measured from a logo's pixels. Pure (no DOM): the browser draws the logo on a small canvas and passes the
 * RGBA bytes here. Transparent pixels and the white of a logo's background are ignored; saturated colours outweigh greys,
 * so a blue mark on a grey wordmark gives blue. A logo with no colour at all gives its darkest grey.
 */
import { rgbToHex, type Rgb } from "./colour"

type Bucket = { r: number; g: number; b: number; n: number; weight: number; chroma: number; light: number }

function hsl(r: number, g: number, b: number) {
  const max = Math.max(r, g, b) / 255
  const min = Math.min(r, g, b) / 255
  const light = (max + min) / 2
  const chroma = max - min
  const sat = chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * light - 1))
  return { light, sat, chroma }
}

function distance(a: Rgb, b: Rgb) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** Up to `max` distinct brand colours, most important first. Empty when the image has no usable pixels. */
export function paletteFromPixels(rgba: ArrayLike<number>, max = 4): string[] {
  const buckets = new Map<number, Bucket>()
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i],
      g = rgba[i + 1],
      b = rgba[i + 2],
      a = rgba[i + 3]
    if (a < 128) continue
    const { light, sat, chroma } = hsl(r, g, b)
    if (light > 0.93) continue // background white / paper
    const colourful = sat > 0.2 && chroma > 0.12
    const weight = colourful ? 1 + sat * 3 : 0.15
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const k = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0, weight: 0, chroma, light }
    k.r += r
    k.g += g
    k.b += b
    k.n += 1
    k.weight += weight
    buckets.set(key, k)
  }
  const ranked = [...buckets.values()].sort((x, y) => y.weight - x.weight)
  const picked: Rgb[] = []
  for (const k of ranked) {
    const rgb: Rgb = [k.r / k.n, k.g / k.n, k.b / k.n]
    if (picked.some((p) => distance(p, rgb) < 64)) continue
    picked.push(rgb)
    if (picked.length >= max) break
  }
  // Colourful colours first; a monochrome logo keeps its darkest tone first.
  const colourful = picked.filter((p) => hsl(...p).sat > 0.2 && hsl(...p).chroma > 0.12)
  const greys = picked.filter((p) => !colourful.includes(p)).sort((x, y) => hsl(...x).light - hsl(...y).light)
  return [...colourful, ...greys].map(rgbToHex)
}
