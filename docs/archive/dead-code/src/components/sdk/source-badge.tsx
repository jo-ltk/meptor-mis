import { cn } from "@/lib/utils"

/** Dot colours reuse the chart series meaning: 1 Google, 2 Meta, 3 gold (referral), 4 neutral. */
function dot(source: string) {
  const s = source.toLowerCase()
  if (s.includes("google")) return "bg-chart-1"
  if (s.includes("meta") || s.includes("facebook") || s.includes("instagram")) return "bg-chart-2"
  if (s.includes("referral") || s.includes("reference")) return "bg-chart-3"
  return "bg-chart-4"
}

/** Lead source as quiet text with a small coloured dot, so channels can be scanned without a loud badge. */
export function SourceBadge({ source, className }: { source: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-muted-foreground", className)}>
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dot(source))} />
      {source}
    </span>
  )
}
