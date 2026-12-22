"use client"

/**
 * The income figures are server-rendered; the list below them changes at once on a save or delete. This shares each change with the
 * figures, so deleting a record takes it out of Proposed, Expected and Outstanding in the same moment it leaves the list.
 */
import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { WalletIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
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
}
const IncomeLiveContext = createContext<Ctx>({ publish: () => {}, figures: (server) => server, basis: null, pending: NONE })

export function IncomeLiveProvider({ data, basis, children }: { data: LiveIncome[]; basis: IncomeBasis; children: React.ReactNode }) {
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
      figures: (server: IncomeFigures, currency: string) => (pending.size ? applyIncomeChanges(server, currency, pending, data, basis) : server),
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

/** The headline income card of one currency. */
export function IncomeKpi({ server, currency, target, scope }: { server: IncomeFigures; currency: string; target: number | null; scope: string }) {
  const c = useIncomeLive().figures(server, currency)
  const targetsPending = useTargetLive().pending.size > 0
  const label = `Collected income — ${scope} only (${currency})`
  if (targetsPending)
    return <KpiCard label={label} icon={WalletIcon} value={formatMoney(c.collected, currency)} comparison="Updating target progress…" />
  const shortfall = target ? Math.max(target - c.collected, 0) : 0
  return (
    <KpiCard
      label={label}
      icon={WalletIcon}
      meta="By payment date · excludes BD payments (below)"
      value={formatMoney(c.collected, currency)}
      comparison={
        target ? (
          <>
            <b>{formatPct((c.collected / target) * 100)}</b> of target (basis: collected by payment date)
            {shortfall ? (
              <>
                {" "}
                · shortfall <b>{formatMoney(shortfall, currency)}</b>
              </>
            ) : null}
          </>
        ) : (
          "No target set for this period"
        )
      }
      target={target ? { actual: c.collected, target, format: (n) => formatMoney(n, currency, { compact: true }) } : null}
      footer={[
        { label: "Outstanding", value: formatMoney(c.outstanding, currency) },
        { label: "Proposed", value: formatMoney(c.proposed, currency) },
        { label: "Expected", value: formatMoney(c.expected, currency) },
      ]}
      footerInset
    />
  )
}
