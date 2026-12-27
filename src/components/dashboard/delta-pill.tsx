import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon } from "lucide-react"
import { formatSignedPct } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * Signed delta with an arrow – never colour alone.
 * Up = success, down = destructive. With `invert` (cost, drop-offs) a fall is good: it keeps the
 * arrow but uses neutral foreground, and a rise turns destructive.
 */
export function DeltaPill({
  value,
  invert = false,
  className,
  label,
}: {
  value: number | null | undefined
  invert?: boolean
  className?: string
  label?: string
}) {
  if (value === null || value === undefined || Number.isNaN(value)) return null
  const flat = Math.abs(value) < 0.05
  const up = !flat && value > 0
  const good = invert ? !up : up
  const tone = flat
    ? "bg-muted text-muted-foreground"
    : good
      ? up
        ? "bg-success-soft text-success"
        : "bg-muted text-foreground"
      : "bg-destructive-soft text-destructive"
  const Icon = flat ? ArrowRightIcon : up ? ArrowUpIcon : ArrowDownIcon
  const text = formatSignedPct(value)
  return (
    <span
      className={cn("inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-xs font-medium tabular-nums", tone, className)}
      aria-label={label ? `${label}: ${text}` : `${flat ? "No change" : up ? "Up" : "Down"} ${text}`}
    >
      <Icon aria-hidden className="size-3" strokeWidth={2} />
      {text}
    </span>
  )
}

/**
 * Compact signed change for dense tables: arrow + sign, in neutral foreground (a rise is not good
 * for every metric – e.g. lost leads – so tables never colour-code direction).
 */
export function DeltaText({ text, direction, className }: { text: string; direction: "up" | "down" | "flat"; className?: string }) {
  const Icon = direction === "up" ? ArrowUpIcon : direction === "down" ? ArrowDownIcon : ArrowRightIcon
  return (
    <span
      className={cn("inline-flex items-center justify-end gap-1 tabular-nums", direction === "flat" && "text-muted-foreground", className)}
    >
      <Icon aria-hidden className="size-3 shrink-0 text-muted-foreground" strokeWidth={2} />
      <span className="sr-only">{direction === "up" ? "Up" : direction === "down" ? "Down" : "No change"} </span>
      {text}
    </span>
  )
}
