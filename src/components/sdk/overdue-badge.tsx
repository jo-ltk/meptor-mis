import { Badge } from "@/components/sdk/badge"
import { cn } from "@/lib/utils"

/** Urgency tiers: 1-2 days amber, 3-7 days soft red, over 7 days solid red. */
function tier(days: number) {
  if (days <= 2) return "bg-warning-soft text-warning"
  if (days <= 7) return "bg-destructive-soft text-destructive"
  return "bg-destructive text-white dark:text-background"
}

/** Left-edge accent for the first cell of an overdue row, same tiers as the pill (inset shadow, so it works on table cells). */
export function overdueStrip(days: number | null | undefined) {
  if (!days || days <= 0) return undefined
  if (days <= 2) return "shadow-[inset_3px_0_0_0_var(--warning)]"
  if (days <= 7) return "shadow-[inset_3px_0_0_0_var(--destructive)]"
  return "shadow-[inset_4px_0_0_0_var(--destructive)]"
}

/** "N days overdue" pill that gets stronger the later the follow-up is. Renders nothing for 0 or fewer days. */
export function OverdueBadge({ days, className }: { days: number; className?: string }) {
  if (!(days > 0)) return null
  return (
    <Badge variant="outline" className={cn("border-transparent", tier(days), className)}>
      {days} {days === 1 ? "day" : "days"} overdue
    </Badge>
  )
}
