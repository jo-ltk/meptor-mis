type Point = readonly [x: number, y: number]
const n = (v: number) => Math.round(v * 100) / 100

/**
 * A smooth SVG path through every point that never goes above or below its neighbours (monotone cubic, Fritsch and Carlson): the line
 * does not show a peak or a dip that is not in the figures.
 */
export function monotonePath(points: readonly Point[]): string {
  if (!points.length) return ""
  const slope = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]))
  const tangent = points.map((_, i) => {
    if (i === 0) return slope[0] ?? 0
    if (i === points.length - 1) return slope[i - 1]
    return slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2
  })
  slope.forEach((s, i) => {
    if (s === 0) return void (tangent[i] = tangent[i + 1] = 0)
    const size = Math.hypot(tangent[i] / s, tangent[i + 1] / s)
    if (size > 3) {
      tangent[i] = (3 * tangent[i]) / size
      tangent[i + 1] = (3 * tangent[i + 1]) / size
    }
  })
  return points.slice(1).reduce(
    (path, [x, y], i) => {
      const [px, py] = points[i]
      const third = (x - px) / 3
      return `${path}C${n(px + third)},${n(py + tangent[i] * third)} ${n(x - third)},${n(y - tangent[i + 1] * third)} ${n(x)},${n(y)}`
    },
    `M${n(points[0][0])},${n(points[0][1])}`,
  )
}
