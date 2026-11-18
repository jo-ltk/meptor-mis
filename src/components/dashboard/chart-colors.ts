/**
 * Fixed series colours – the same meaning on every chart in the app.
 * Google / Income / primary metric = chart-1 · Meta / comparison = chart-2 · Target = chart-3 (gold) ·
 * other / previous / neutral = chart-4 · emphasis (current, selected) = chart-5.
 */
export const SERIES = {
  google: 1,
  income: 1,
  primary: 1,
  meta: 2,
  comparison: 2,
  target: 3,
  neutral: 4,
  other: 4,
  emphasis: 5,
} as const

export type ChartColorIndex = 1 | 2 | 3 | 4 | 5

export const chartColor = (i: ChartColorIndex) => `var(--chart-${i})`
