import { HoverLink as Link } from "@/components/hover-link"
import { OtherTabs } from "@/components/records/action-menu"
import { GlidePill } from "@/components/sdk/glide-pill"
import { TAB, TAB_LIST } from "@/components/sdk/styles"
import { foldTabsByWidth } from "@/lib/fold-tabs"
import { formatInt } from "@/lib/format"
import { cn } from "@/lib/utils"

export type ViewTab = { value: string; label: string; count?: number; href: string; attention?: boolean }

/** The saved views of a list, as plain links, with their counts where known. `attention` marks a count that needs action. */
export function ViewTabs({ label, value, items }: { label: string; value: string; items: ViewTab[] }) {
  const { shown, menus } = foldTabsByWidth(items, (x) => x.value === value)
  return (
    <nav aria-label={label} className="flex min-w-0 items-center gap-1">
      <div className={cn(TAB_LIST, "min-w-0")}>
        <GlidePill />
        {shown.map(({ tab: x, className }) => {
          const on = x.value === value
          return (
            <Link key={x.value} href={x.href} scroll={false} aria-current={on ? "page" : undefined} className={cn(TAB, className)}>
              {x.label}
              {x.count !== undefined && (
                <span className={cn("text-xs tabular-nums", x.attention && x.count > 0 ? "text-warning" : "text-muted-foreground")}>
                  {formatInt(x.count)}
                </span>
              )}
            </Link>
          )
        })}
      </div>
      {menus.map((m) => (
        <OtherTabs key={m.className} tabs={m.rest} className={cn("sm:size-9", m.className)} />
      ))}
    </nav>
  )
}
