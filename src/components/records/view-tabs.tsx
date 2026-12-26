import { HoverLink as Link } from "@/components/hover-link"
import { OtherTabs } from "@/components/records/action-menu"
import { foldTabs } from "@/lib/fold-tabs"
import { formatInt } from "@/lib/format"
import { cn } from "@/lib/utils"

export type ViewTab = { value: string; label: string; count?: number; href: string; attention?: boolean }

/** The saved views of a list, as plain links, with their counts where known. `attention` marks a count that needs action. */
export function ViewTabs({ label, value, items }: { label: string; value: string; items: ViewTab[] }) {
  const { shown, rest } = foldTabs(items, (x) => x.value === value)
  return (
    <nav aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto px-1 py-1 [scrollbar-width:none]">
      {shown.map((x) => {
        const on = x.value === value
        return (
          <Link
            key={x.value}
            href={x.href}
            scroll={false}
            aria-current={on ? "page" : undefined}
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-label whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9",
              on ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {x.label}
            {x.count !== undefined && (
              <span
                className={cn(
                  "min-w-5 rounded-full px-1.5 text-center text-xs leading-5 tabular-nums",
                  on ? "bg-primary-foreground/20" : x.attention && x.count > 0 ? "bg-warning-soft text-warning" : "bg-muted",
                )}
              >
                {formatInt(x.count)}
              </span>
            )}
          </Link>
        )
      })}
      <OtherTabs tabs={rest} className="sm:size-9" />
    </nav>
  )
}
