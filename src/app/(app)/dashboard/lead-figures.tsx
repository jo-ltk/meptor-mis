"use client"

/**
 * The lead pages' figures are server-rendered, but an archive hides the row in the browser at once. These pieces take the
 * archived record out of the KPI cards and the "Showing …" pager in the same render, without waiting for the refreshed
 * page. Each fact comes from the same payload as the figures, so once the server payload no longer holds the record its
 * fact is gone too and nothing is subtracted twice.
 */
import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { CircleCheckIcon, UsersIcon } from "lucide-react"
import { BdCursorPager } from "@/components/business-development/shared"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { adjustFigures, type LeadFact, type LeadFigureNumbers } from "@/lib/lead-figures"
import { formatInt, formatPct } from "@/lib/format"

/** Same rounding as the reporting engine's `pct` (not imported: that would bring the engine into the browser). */
const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null)

type Ctx = { pending: LeadFact[]; remove: (id: string) => void }
const LeadFiguresContext = createContext<Ctx>({ pending: [], remove: () => {} })

export function LeadFiguresProvider({ facts, children }: { facts: LeadFact[]; children: React.ReactNode }) {
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  // Once the server no longer sends a record it is forgotten, so a later restore is counted again.
  const [seenFacts, setSeenFacts] = useState(facts)
  if (facts !== seenFacts) {
    setSeenFacts(facts)
    const kept = [...removed].filter((id) => facts.some((f) => f.id === id))
    if (kept.length !== removed.size) setRemoved(new Set(kept))
  }
  const remove = useCallback((id: string) => setRemoved((ids) => new Set(ids).add(id)), [])
  const value = useMemo(() => ({ pending: facts.filter((f) => removed.has(f.id)), remove }), [facts, removed, remove])
  return <LeadFiguresContext.Provider value={value}>{children}</LeadFiguresContext.Provider>
}

/** Tell the page a record left the lists (archived). No-op outside a provider. */
export const useLeadRemoved = () => useContext(LeadFiguresContext).remove

export function LeadKpis({
  numbers,
  adsLabel,
  wonLabel,
  periodName,
}: {
  numbers: LeadFigureNumbers
  adsLabel: string | null
  wonLabel: string | null
  periodName: string
}) {
  const n = adjustFigures(numbers, useContext(LeadFiguresContext).pending)
  const conversions = wonLabel ? `${wonLabel} in period` : "Conversions"
  const lostOpen = [
    { label: "Lost", value: formatInt(n.lost) },
    { label: "Open now", value: formatInt(n.open) },
  ]
  return (
    <section aria-label="Key figures" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {adsLabel ? (
        <>
          <KpiCard label={`${adsLabel} enquiries`} icon={UsersIcon} value={formatInt(n.total)} comparison={<>Enquiries dated {periodName}</>} />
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
  )
}

/** Charts and breakdown cards are not recomputed in the browser: while one is out of date it says so instead. */
export function Recalculating({ children }: { children: React.ReactNode }) {
  if (!useContext(LeadFiguresContext).pending.length) return <>{children}</>
  return (
    <p role="status" className="rounded-lg border border-dashed border-border p-4 text-body-sm text-muted-foreground">
      Updating figures…
    </p>
  )
}

export function OutsidePeriodNote({ count, periodName }: { count: number; periodName: string }) {
  const n = count - useContext(LeadFiguresContext).pending.filter((f) => f.listed && !f.inPeriod).length
  if (n <= 0) return null
  return (
    <>
      {" "}
      {formatInt(n)} {n === 1 ? "enquiry" : "enquiries"} outside {periodName} {n === 1 ? "is" : "are"} listed here but not counted in the
      figures above.
    </>
  )
}

export function LeadPager({ total, shown, ...rest }: React.ComponentProps<typeof BdCursorPager> & { total: number }) {
  const gone = useContext(LeadFiguresContext).pending.filter((f) => f.listed).length
  return <BdCursorPager {...rest} total={Math.max(0, total - gone)} shown={Math.max(0, shown - gone)} />
}
