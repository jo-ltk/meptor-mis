import { CircleCheckIcon, UsersIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { formatInt, formatPct } from "@/lib/format"
import { pct } from "@/lib/reporting/engine"

export type LeadFigureNumbers = Record<"total" | "google" | "meta" | "won" | "lost" | "open" | "overdue", number> & {
  /** Every record of this type now, whatever its date. */
  standing: Record<"open" | "on_hold" | "won" | "lost", number>
}

export function LeadKpis({
  numbers: n,
  adsLabel,
  wonLabel,
  periodName,
  plural,
}: {
  plural: string
  numbers: LeadFigureNumbers
  adsLabel: string | null
  wonLabel: string | null
  periodName: string
}) {
  const conversions = wonLabel ? `${wonLabel} in period` : "Conversions"
  const lostOpen = [
    { label: "Lost in period", value: formatInt(n.lost) },
    { label: "Open now (all dates)", value: formatInt(n.open) },
  ]
  const s = n.standing
  return (
    <>
      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {adsLabel ? (
          <>
            <KpiCard
              label={`${adsLabel} enquiries`}
              icon={UsersIcon}
              value={formatInt(n.total)}
              comparison={<>Enquiries dated {periodName}</>}
            />
            <KpiCard label={conversions} icon={CircleCheckIcon} value={formatInt(n.won)} comparison={<>Reached the final stage</>} />
            <KpiCard
              label="Conversion rate"
              value={formatPct(pct(n.won, n.total))}
              comparison={<>Conversions ÷ enquiries, {adsLabel} only</>}
              footer={lostOpen}
            />
            <KpiCard label="Overdue follow-ups" value={formatInt(n.overdue)} comparison={<>{adsLabel} leads, latest data</>} />
          </>
        ) : (
          <>
            <KpiCard label="Total enquiries" icon={UsersIcon} value={formatInt(n.total)} comparison={<>Enquiries dated {periodName}</>} />
            {(["google", "meta"] as const).map((p) => (
              <KpiCard
                key={p}
                label={p === "google" ? "Google Ads enquiries" : "Meta Ads enquiries"}
                value={formatInt(n[p])}
                comparison={
                  <>
                    <b>{formatPct(pct(n[p], n.total))}</b> of enquiries
                  </>
                }
              />
            ))}
            <KpiCard
              label={conversions}
              icon={CircleCheckIcon}
              value={formatInt(n.won)}
              comparison={
                <>
                  <b>{formatPct(pct(n.won, n.total))}</b> conversion
                </>
              }
              footer={lostOpen}
            />
          </>
        )}
      </section>
      {/* "Total 5" counts one period and "Open 4" every date: without this line the two could not be brought together. */}
      <p className="-mt-2 text-caption text-muted-foreground">
        All {adsLabel ? `${adsLabel} ` : ""}
        {plural} now: <b>{formatInt(s.open + s.on_hold + s.won + s.lost)}</b> = {formatInt(s.open)} open + {formatInt(s.on_hold)} on hold +{" "}
        {formatInt(s.won)} {(wonLabel ?? "converted").toLowerCase()} + {formatInt(s.lost)} lost, whatever their enquiry date. Archived
        records are not counted.
      </p>
    </>
  )
}
