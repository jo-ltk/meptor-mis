import { HeroChip } from "@/components/page-hero"
import { RefreshOnReturn } from "@/components/refresh-on-return"
import { Hint } from "@/components/sdk/hint"
import { daysBetween, formatDate, type ISODate } from "@/lib/dates"
import { DATA_TYPE_LABEL, type DataType } from "@/lib/domain"

export type Freshness = { dataType: string; reportingDate: string; committedAt: Date | string }[]

/**
 * Hero chip with the date the data is current as of: the newer of the latest successful import and the
 * latest dated activity (manual entries made today count, even when the last import is old). Turns to a
 * warning only when that date is older than 8 days. The tooltip lists the last import per data type.
 */
export function DataFreshness(props: Parameters<typeof FreshnessChip>[0]) {
  return (
    <>
      <RefreshOnReturn />
      <FreshnessChip {...props} />
    </>
  )
}

function FreshnessChip({
  imports,
  today,
  activityDate,
}: {
  imports: Freshness
  today: ISODate
  /** Latest enquiry / stage / income / payment date in the loaded data (engine.latestActivityDate()). */
  activityDate?: ISODate | null
}) {
  const latestImport = imports.length
    ? imports
        .map((i) => i.reportingDate)
        .sort()
        .at(-1)!
    : null
  const latest = [latestImport, activityDate && activityDate <= today ? activityDate : null]
    .filter((d): d is string => !!d)
    .sort()
    .at(-1)
  if (!latest) return <HeroChip label="Data" value="No imports yet" tone="warning" />
  const age = daysBetween(latest, today)
  const stale = age > 8
  return (
    <Hint
      className="focus-visible:ring-hero-foreground focus-visible:ring-offset-hero"
      content={
        <div className="grid gap-1 text-xs">
          <span className="font-medium">Data as of {formatDate(latest)}</span>
          {activityDate && latestImport && activityDate > latestImport && (
            <span>
              Latest activity {formatDate(activityDate)} is newer than the latest import {formatDate(latestImport)}.
            </span>
          )}
          {imports.length > 0 && <span className="font-medium">Last successful import per data type</span>}
          {imports.map((i) => (
            <span key={i.dataType}>
              {DATA_TYPE_LABEL[i.dataType as DataType] ?? i.dataType}: as of {formatDate(i.reportingDate)}
            </span>
          ))}
          {stale && <span>The newest data is {age} days old – snapshot figures may be out of date.</span>}
        </div>
      }
    >
      <HeroChip label={stale ? "Data is old · as of" : "Data as of"} value={formatDate(latest)} tone={stale ? "warning" : "success"} />
    </Hint>
  )
}
