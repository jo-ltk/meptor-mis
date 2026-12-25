import { formatPct, pctChange } from "@/lib/format"
import { cn } from "@/lib/utils"

type Tone = "up" | "down" | "flat"

/** ±5% counts as "steady" so small wobbles don't read as news. */
const toneOf = (change: number | null): Tone => (change === null || Math.abs(change) < 5 ? "flat" : change > 0 ? "up" : "down")

const TAKEAWAY: Record<Tone, { label: Record<"growth" | "outcome", string>; className: string }> = {
  up: { label: { growth: "Growing", outcome: "Improving" }, className: "bg-success-soft text-success" },
  down: { label: { growth: "Slowing", outcome: "Weaker" }, className: "bg-destructive/10 text-destructive" },
  flat: { label: { growth: "Steady", outcome: "Steady" }, className: "bg-muted text-muted-foreground" },
}

/** One-word verdict beside a section heading: compares a summed figure with the previous period. */
export function Takeaway({ value, previous, kind }: { value: number; previous: number; kind: "growth" | "outcome" }) {
  const change = pctChange(value, previous)
  if (change === null && value === 0) return null
  const tone = change === null ? "up" : toneOf(change)
  const t = TAKEAWAY[tone]
  return (
    <span
      className={cn("inline-flex h-[22px] items-center rounded-full px-2.5 text-xs font-medium", t.className)}
      title={
        change === null
          ? "Nothing in the previous period"
          : `${formatPct(Math.abs(change))} ${change >= 0 ? "up" : "down"} on the previous period`
      }
    >
      {t.label[kind]}
    </span>
  )
}
