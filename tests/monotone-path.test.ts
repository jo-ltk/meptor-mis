import { describe, expect, it } from "vitest"
import { monotonePath } from "@/lib/monotone-path"

const curves = (path: string) =>
  [...path.matchAll(/C([-\d.]+),([-\d.]+) ([-\d.]+),([-\d.]+) ([-\d.]+),([-\d.]+)/g)].map((m) => m.slice(1).map(Number))

describe("the line of the money chart", () => {
  const points = [
    [0, 80],
    [50, 20],
    [100, 20],
    [150, 90],
    [200, 0],
  ] as const

  it("goes through every real point", () => {
    const path = monotonePath(points)
    expect(path.startsWith("M0,80")).toBe(true)
    expect(curves(path).map((c) => [c[4], c[5]])).toEqual(points.slice(1).map((p) => [...p]))
  })

  it("never shows a peak or a dip that is not in the figures", () => {
    curves(monotonePath(points)).forEach(([, y1, , y2], i) => {
      const [low, high] = [points[i][1], points[i + 1][1]].sort((a, b) => a - b)
      for (const y of [y1, y2]) {
        expect(y).toBeGreaterThanOrEqual(low - 0.01)
        expect(y).toBeLessThanOrEqual(high + 0.01)
      }
    })
  })

  it("draws nothing without points, and one point for one month", () => {
    expect(monotonePath([])).toBe("")
    expect(monotonePath([[3, 4]])).toBe("M3,4")
  })
})
