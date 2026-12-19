"use client"

/**
 * A pre-formatted KPI figure ("₹1,23,456", "45.2%"). Rendered exactly as given, always:
 * the old count-up animation showed a wrong (smaller) number for ~1s on every page load,
 * which staff and screenshots read as the real figure. Data accuracy beats the flourish.
 * `duration` is kept for call-site compatibility and ignored.
 */
export function CountUp({ text }: { text: string; duration?: number }) {
  return <span>{text}</span>
}
