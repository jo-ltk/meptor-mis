import { firstLetter } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Company endings say nothing about who it is: without this most employers became "?L". */
const ENDINGS = /^(pvt|private|ltd|limited|llp|llc|inc|co|company|corp|corporation|plc|&|and)[.,]*$/i
const initials = (name: string) => {
  const p = name
    .trim()
    .split(/\s+/)
    .filter((w, i) => i === 0 || !ENDINGS.test(w))
  return (firstLetter(p[0]) + (p.length > 1 ? firstLetter(p.at(-1)) : "")).toUpperCase() || "?"
}

/** Away from red, amber and green, which mean a status. */
const HUES = [195, 225, 255, 285, 315, 345]
const hueOf = (name: string) => HUES[[...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7) % HUES.length]

export function RecordAvatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  return (
    <span
      aria-hidden
      style={{ "--h": hueOf(name) } as React.CSSProperties}
      className={cn(
        "tint-tile grid shrink-0 place-items-center rounded-full font-medium select-none",
        size === "lg" ? "size-12 text-base" : size === "sm" ? "size-8 text-xs" : "size-10 text-sm",
      )}
    >
      {initials(name)}
    </span>
  )
}

/** `long`: a value such as an email, given two columns. `wide`: free text, given the whole row. */
export type Fact = { label: string; value: React.ReactNode; long?: boolean; wide?: boolean }

/** Label above value, in as many columns as fit the space it sits in. Empty values say so quietly unless `hideEmpty`. */
export function Facts({ items, hideEmpty = false, empty = "Not added" }: { items: Fact[]; hideEmpty?: boolean; empty?: string }) {
  const blank = (v: React.ReactNode) => v === null || v === undefined || v === ""
  const shown = hideEmpty ? items.filter((x) => !blank(x.value)) : items
  if (!shown.length) return null
  return (
    <div className="@container">
      <dl className="grid grid-flow-row-dense grid-cols-1 gap-x-4 gap-y-3 @3xs:grid-cols-2 @md:grid-cols-3">
        {shown.map((x) => (
          <div key={x.label} className={cn("min-w-0", x.long && "@3xs:col-span-2", x.wide && "col-span-full")}>
            <dt className="text-caption text-muted-foreground">{x.label}</dt>
            <dd className={cn("mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]", blank(x.value) ? "text-muted-foreground" : "font-medium")}>
              {blank(x.value) ? empty : x.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
