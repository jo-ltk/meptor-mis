import { OverdueBadge } from "@/components/sdk/overdue-badge"
import { Badge } from "@/components/ui/badge"
import { daysBetween, formatDate } from "@/lib/dates"

/** A follow-up date and how urgent it is. `due` = this stage counts as overdue (on-hold stages may not, a setting). */
export function FollowUpText({ date, today, due }: { date: string; today: string; due: boolean }) {
  const late = daysBetween(date, today)
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="whitespace-nowrap">{formatDate(date)}</span>
      {due && late > 0 && <OverdueBadge days={late} />}
      {due && late === 0 && (
        <Badge variant="outline" className="border-transparent bg-accent text-primary">
          Today
        </Badge>
      )}
    </span>
  )
}
