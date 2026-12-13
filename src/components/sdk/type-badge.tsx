import { BriefcaseBusinessIcon, Building2Icon, UserRoundIcon } from "lucide-react"
import { LEAD_TYPE_LABEL, isLeadType } from "@/lib/domain"
import { cn } from "@/lib/utils"

/** Lead type: a tinted icon beside plain text (candidate teal, employer gold, HR service slate). No filled pill, so it stays calm in dense tables. */
const TYPE = {
  candidate: { icon: UserRoundIcon, tone: "text-primary" },
  employer: { icon: Building2Icon, tone: "text-gold-ink" },
  hr_service: { icon: BriefcaseBusinessIcon, tone: "text-slate-500 dark:text-slate-300" },
} as const

export function TypeBadge({ type, className }: { type: string; className?: string }) {
  if (!isLeadType(type)) return <span className={cn("text-muted-foreground", className)}>{type}</span>
  const { icon: Icon, tone } = TYPE[type]
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-muted-foreground", className)}>
      <Icon aria-hidden className={cn("size-3.5 shrink-0", tone)} />
      {LEAD_TYPE_LABEL[type]}
    </span>
  )
}
