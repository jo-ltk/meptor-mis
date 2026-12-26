"use client"

/**
 * The income figures are server-rendered; the list below them changes at once on a save or delete. This shares each change with the
 * figures, so deleting a record takes it out of Proposed, Expected and Outstanding in the same moment it leaves the list.
 */
import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { ChevronDownIcon, WalletIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { MetricInfo } from "@/components/dashboard/sdk"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible"
import { formatMoney, formatPct } from "@/lib/format"
import {
  applyIncomeChanges,
  pendingIncomeChanges,
  type IncomeBasis,
  type IncomeChange,
  type IncomeChanges,
  type IncomeFigures,
  type LiveIncome,
} from "@/lib/income-live"
import { useTargetLive } from "./target-live"

/** How long a change may stand in for the server's own rows. */
export const SAVED_ROW_MS = 45_000
const NONE: IncomeChanges = new Map()

type Ctx = {
  publish: (id: string, change: IncomeChange) => void
  figures: (server: IncomeFigures, currency: string) => IncomeFigures
  /** null outside the income page. */
  basis: IncomeBasis | null
  /** Changes the server's rows do not show yet. */
  pending: IncomeChanges
  data: readonly LiveIncome[]
}
const IncomeLiveContext = createContext<Ctx>({ publish: () => {}, figures: (server) => server, basis: null, pending: NONE, data: [] })

export function IncomeLiveProvider({
  data,
  basis,
  children,
}: {
  /** The records on screen and the ones changed last: a save made here is confirmed by them. */
  data: LiveIncome[]
  basis: IncomeBasis
  children: React.ReactNode
}) {
  const [changes, setChanges] = useState<IncomeChanges>(NONE)
  // A change the server has caught up with is forgotten, so a later edit from elsewhere is not overridden.
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    const kept = pendingIncomeChanges(changes, data, basis.range)
    if (kept.size !== changes.size) setChanges(kept)
  }
  const publish = useCallback((id: string, change: IncomeChange) => {
    setChanges((m) => new Map(m).set(id, change))
    setTimeout(
      () =>
        setChanges((m) => {
          if (m.get(id) !== change) return m
          const next = new Map(m)
          next.delete(id)
          return next
        }),
      SAVED_ROW_MS,
    )
  }, [])
  const value = useMemo(() => {
    const pending = pendingIncomeChanges(changes, data, basis.range)
    return {
      publish,
      basis,
      pending,
      data,
      figures: (server: IncomeFigures, currency: string) =>
        pending.size ? applyIncomeChanges(server, currency, pending, data, basis) : server,
    }
  }, [changes, data, basis, publish])
  return <IncomeLiveContext.Provider value={value}>{children}</IncomeLiveContext.Provider>
}

export const useIncomeLive = () => useContext(IncomeLiveContext)

/** Shows `fallback` instead of a server-rendered income figure that a save on this screen has already changed. */
export function WhileIncomePending({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  return <>{useIncomeLive().pending.size ? fallback : children}</>
}

/** Income plus BD payments of one currency: the same live figure as the headline card, so both change in the same moment. */
export function CombinedCollected({ server, currency, bdPaid }: { server: IncomeFigures; currency: string; bdPaid: number }) {
  return <>{formatMoney(useIncomeLive().figures(server, currency).collected + bdPaid, currency)}</>
}

/** Everything billed and not paid in one currency, Business Development included, following the saves on this screen. */
export function CombinedOutstanding({ server, currency, bdUnpaid }: { server: IncomeFigures; currency: string; bdUnpaid: number }) {
  return <>{formatMoney(useIncomeLive().figures(server, currency).outstanding + bdUnpaid, currency)}</>
}

/** The headline income card of one currency. */
export function IncomeKpi({
  server,
  currency,
  target,
  scope,
}: {
  server: IncomeFigures
  currency: string
  target: number | null
  scope: string
}) {
  const c = useIncomeLive().figures(server, currency)
  const targetsPending = useTargetLive().pending.size > 0
  const toGo = target ? Math.max(target - c.collected, 0) : 0
  return (
    <div className="flex h-full flex-col gap-2">
      <KpiCard
        className="h-auto flex-1"
        label={`Got (${currency})`}
        icon={WalletIcon}
        meta={
          <MetricInfo label={`money got in ${currency}`}>
            <b>Got</b>: collected income from {scope} only, by payment date in this period. It excludes BD payments. <b>Still to get</b>:
            billed but not paid yet. <b>Goal</b>: the target set for this period; progress uses the basis: collected by payment date.
          </MetricInfo>
        }
        value={formatMoney(c.collected, currency)}
        comparison={
          targetsPending ? (
            "Updating the goal…"
          ) : target ? (
            toGo ? (
              <>
                <b>{formatMoney(toGo, currency)}</b> more to reach the goal ({formatPct((c.collected / target) * 100)} done)
              </>
            ) : (
              <>
                Goal reached (<b>{formatPct((c.collected / target) * 100)}</b>)
              </>
            )
          ) : (
            "No goal set for this period"
          )
        }
        target={
          target && !targetsPending
            ? { actual: c.collected, target, name: "Goal", format: (n) => formatMoney(n, currency, { compact: true }) }
            : null
        }
        footer={[{ label: `Still to get (${scope} only)`, value: formatMoney(c.outstanding, currency) }]}
        footerInset
      />
      <Collapsible className="group/unbilled">
        <CollapsibleTrigger className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-body-sm max-sm:min-h-11 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          Not billed yet
          <ChevronDownIcon
            aria-hidden
            className="size-4 transition-transform group-data-open/unbilled:rotate-180 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <p className="px-2 pb-1 text-body-sm text-muted-foreground [&_b]:font-semibold [&_b]:text-foreground">
            Proposed <b>{formatMoney(c.proposed, currency)}</b> · Expected <b>{formatMoney(c.expected, currency)}</b>
          </p>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  )
}
