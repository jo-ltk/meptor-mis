let last = 0

/**
 * A short burst for something good that has just been saved: a candidate joined, a payment, an import, a reached target. Called where the
 * save is answered, so a reload or an old record never shows it, and two at once show one. The drawing is only downloaded now.
 */
export function cheer(kind: "dots" | "balloons" = "dots") {
  const now = performance.now()
  if (last && now - last < 3000) return
  last = now
  void import("./fx").then((m) => m.celebrate(kind)).catch(() => {})
}
