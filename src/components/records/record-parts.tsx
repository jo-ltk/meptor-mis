import { cn } from "@/lib/utils"

const initials = (name: string) => {
  const p = name.trim().split(/\s+/)
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? (p.at(-1)?.[0] ?? "") : "")).toUpperCase() || "?"
}

export function RecordAvatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-accent font-semibold text-primary select-none",
        size === "lg" ? "size-12 text-base" : "size-10 text-[0.8125rem]",
      )}
    >
      {initials(name)}
    </span>
  )
}

export type Fact = { label: string; value: React.ReactNode; wide?: boolean }

/** Label above value, two columns from sm up. Empty values say so quietly unless `hideEmpty`. */
export function Facts({ items, hideEmpty = false, empty = "Not added" }: { items: Fact[]; hideEmpty?: boolean; empty?: string }) {
  const blank = (v: React.ReactNode) => v === null || v === undefined || v === ""
  const shown = hideEmpty ? items.filter((x) => !blank(x.value)) : items
  if (!shown.length) return null
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      {shown.map((x) => (
        <div key={x.label} className={cn("min-w-0", x.wide && "sm:col-span-2")}>
          <dt className="text-caption text-muted-foreground">{x.label}</dt>
          <dd className={cn("mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]", blank(x.value) ? "text-muted-foreground" : "font-medium")}>
            {blank(x.value) ? empty : x.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
