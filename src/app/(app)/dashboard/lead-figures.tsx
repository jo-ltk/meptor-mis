"use client"

/**
 * The lead pages' figures are server-rendered, but an archive or an edit changes the row in the browser at once. These pieces take
 * the archived record out of the KPI cards and the "Showing …" pager, and move an edited one between them, in the same render,
 * without waiting for the refreshed page. Each fact comes from the same payload as the figures, so once the server payload no longer holds the record its
 * fact is gone too and nothing is subtracted twice.
 */
import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { CircleCheckIcon, UsersIcon } from "lucide-react"
import { BdCursorPager } from "@/components/business-development/shared"
import { KpiCard } from "@/components/dashboard/kpi-card"
import {
  adjustFigures,
  applyLeadEdits,
  factAfterEdit,
  pendingEdits,
  type LeadEdit,
  type LeadFact,
  type LeadFigureBasis,
  type LeadFigureNumbers,
} from "@/lib/lead-figures"
import { formatInt, formatPct } from "@/lib/format"
import { cn } from "@/lib/utils"

/** Same rounding as the reporting engine's `pct` (not imported: that would bring the engine into the browser). */
const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null)

type Edit = { before: LeadFact; after: LeadFact }
type Ctx = { pending: LeadFact[]; edits: Edit[]; remove: (id: string) => void; edited: (id: string, edit: LeadEdit) => LeadFact | null }
const LeadFiguresContext = createContext<Ctx>({ pending: [], edits: [], remove: () => {}, edited: () => null })
/** After this long the server's figures are shown even if they do not differ from before the edit. */
const KEEP_MS = 45_000

export function LeadFiguresProvider({
  facts,
  basis,
  children,
}: {
  facts: LeadFact[]
  basis: LeadFigureBasis
  children: React.ReactNode
}) {
  const [edits, setEdits] = useState<Edit[]>([])
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  // Once the server no longer sends a record it is forgotten, so a later restore is counted again.
  const [seenFacts, setSeenFacts] = useState(facts)
  if (facts !== seenFacts) {
    setSeenFacts(facts)
    const kept = [...removed].filter((id) => facts.some((f) => f.id === id))
    if (kept.length !== removed.size) setRemoved(new Set(kept))
    const left = pendingEdits(edits, facts)
    if (left.length !== edits.length) setEdits(left)
  }
  const remove = useCallback((id: string) => setRemoved((ids) => new Set(ids).add(id)), [])
  const edited = useCallback(
    (id: string, edit: LeadEdit) => {
      const fact = facts.find((f) => f.id === id)
      if (!fact) return null
      // Edited again before the refresh: the server's figures still hold the record as it was at first.
      const earlier = edits.find((x) => x.before.id === id)
      const next = { before: earlier?.before ?? fact, after: factAfterEdit(earlier?.after ?? fact, edit, basis) }
      setEdits((list) => pendingEdits([...list.filter((x) => x.before.id !== id), next], facts))
      setTimeout(() => setEdits((list) => list.filter((x) => x !== next)), KEEP_MS)
      return next.after
    },
    [facts, basis, edits],
  )
  const value = useMemo(
    () => ({
      pending: facts.filter((f) => removed.has(f.id)),
      edits: pendingEdits(edits, facts).filter((e) => !removed.has(e.before.id)),
      remove,
      edited,
    }),
    [facts, removed, edits, remove, edited],
  )
  return <LeadFiguresContext.Provider value={value}>{children}</LeadFiguresContext.Provider>
}

/** Tell the page a record left the lists (archived). No-op outside a provider. */
export const useLeadRemoved = () => useContext(LeadFiguresContext).remove
/** Tell the page a record was edited, so the figures above the list move with its row. No-op outside a provider. */
export const useLeadEdited = () => useContext(LeadFiguresContext).edited
/** The figures and charts above the list do not hold a saved change yet. */
export const useFiguresPending = () => {
  const { pending, edits } = useContext(LeadFiguresContext)
  return pending.length > 0 || edits.length > 0
}

export function LeadKpis({
  numbers,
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
  const { pending, edits } = useContext(LeadFiguresContext)
  const n = applyLeadEdits(adjustFigures(numbers, pending), edits)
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
    {s && (
      // "Total 5" counts one period and "Open 4" every date, so without this line the two could not be brought together.
      <p className="-mt-2 text-caption text-muted-foreground">
        All {adsLabel ? `${adsLabel} ` : ""}
        {plural} now: <b>{formatInt(s.open + s.on_hold + s.won + s.lost)}</b> = {formatInt(s.open)} open + {formatInt(s.on_hold)} on hold +{" "}
        {formatInt(s.won)} {(wonLabel ?? "converted").toLowerCase()} + {formatInt(s.lost)} lost, whatever their enquiry date. Archived records are
        not counted.
      </p>
    )}
    </>
  )
}

/**
 * Charts and breakdown cards are not recomputed in the browser: while one is out of date it says so instead. They keep their place, so the
 * list below does not jump up and down again.
 */
export function Recalculating({ children }: { children: React.ReactNode }) {
  const busy = useFiguresPending()
  return (
    <div className="relative">
      {busy && (
        <p
          role="status"
          className="absolute inset-x-0 top-0 rounded-lg border border-dashed border-border p-4 text-body-sm text-muted-foreground"
        >
          Updating figures…
        </p>
      )}
      {/* Same spacing as PageContainer, which these cards sat in directly. */}
      <div className={cn("flex flex-col gap-4 md:gap-5 *:max-w-full *:min-w-0", busy && "invisible")} aria-hidden={busy || undefined}>
        {children}
      </div>
    </div>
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
