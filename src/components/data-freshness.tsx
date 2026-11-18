import { HeroChip } from "@/components/page-hero"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { daysBetween, formatDate, type ISODate } from "@/lib/dates"
import { DATA_TYPE_LABEL, type DataType } from "@/lib/domain"

export type Freshness = { dataType: string; reportingDate: string; committedAt: Date | string }[]

/**
 * Hero chip with the date of the latest successful import; turns to a warning when the data is
 * older than 8 days. The tooltip lists the last import per data type.
 */
export function DataFreshness({ imports, today }: { imports: Freshness; today: ISODate }) {
  if (!imports.length) return <HeroChip label="Data" value="No imports yet" tone="warning" />
  const latest = imports.map((i) => i.reportingDate).sort().at(-1)!
  const age = daysBetween(latest, today)
  const stale = age > 8
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button type="button" className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-hero" />
        }
      >
        <HeroChip label={stale ? "Data is old · as of" : "Data as of"} value={formatDate(latest)} tone={stale ? "warning" : "success"} />
      </TooltipTrigger>
      <TooltipContent>
        <div className="grid gap-1 text-xs">
          <span className="font-medium">Last successful import per data type</span>
          {imports.map((i) => (
            <span key={i.dataType}>
              {DATA_TYPE_LABEL[i.dataType as DataType] ?? i.dataType}: as of {formatDate(i.reportingDate)}
            </span>
          ))}
          {stale && <span>The newest data is {age} days old – snapshot figures may be out of date.</span>}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
