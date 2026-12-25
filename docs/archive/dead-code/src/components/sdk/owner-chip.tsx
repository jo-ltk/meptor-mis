import { cn } from "@/lib/utils"

function initials(name: string) {
  const p = name.trim().split(/\s+/)
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? (p[p.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?"
}

/** Assignee as an initials circle plus name; "Unassigned" when empty. */
export function OwnerChip({ name, avatar = true, className }: { name: string | null | undefined; avatar?: boolean; className?: string }) {
  if (!name) return <span className={cn("text-muted-foreground", className)}>Unassigned</span>
  if (!avatar) return <span className={className}>{name}</span>
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-[10px] font-semibold text-primary">
        {initials(name)}
      </span>
      <span className="text-muted-foreground">{name}</span>
    </span>
  )
}
