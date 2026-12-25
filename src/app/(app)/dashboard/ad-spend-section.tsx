"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@ui-sdk/react/button"
import { HandCoinsIcon, PlusIcon, TrophyIcon, UsersIcon, WalletMinimalIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { adMetrics, spendInRange } from "@/lib/ads/spend"
import {
  applySpendChanges,
  monthLabel,
  pendingSpendChanges,
  recentMonths,
  type SpendChanges,
  type SpendEntry,
} from "@/lib/ads/spend-changes"
import { formatRangeShort, today, type Range } from "@/lib/dates"
import { formatInt, formatMoney } from "@/lib/format"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { cn } from "@/lib/utils"
import { AdReportDrop } from "./ad-report-drop"
import { AdSpendDialog } from "./ad-spend-dialog"

const RECENT = 6
const TILE =
  "grid min-h-16 content-center gap-0.5 rounded-xl border px-3.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * What the ads cost and what came back, and the monthly spend behind it. Worked out here from the monthly entries, so a saved or
 * deleted month changes the figures at once instead of when the page has been read again.
 */
export function AdSpendSection({
  platform,
  label,
  currency,
  range,
  rows,
  leads,
  placements,
  income,
  canEdit,
}: {
  platform: "google" | "meta"
  label: string
  currency: string
  range: Range
  rows: SpendEntry[]
  leads: number
  placements: number
  income: number
  canEdit: boolean
}) {
  const router = useRouter()
  const [changes, setChanges] = useState<SpendChanges>(new Map())
  // A change the server has caught up with is forgotten, so a later edit from elsewhere is not overridden.
  const [seenRows, setSeenRows] = useState(rows)
  if (rows !== seenRows) {
    setSeenRows(rows)
    const kept = pendingSpendChanges(changes, rows)
    if (kept.size !== changes.size) setChanges(kept)
  }
  const pending = pendingSpendChanges(changes, rows)
  useRefreshUntilConfirmed(router, pending.size > 0)
  const shown = applySpendChanges(rows, pending)
  /** The month being typed; "" = any other month. */
  const [editing, setEditing] = useState<string | null>(null)
  const [all, setAll] = useState(false)

  const x = adMetrics({ spend: spendInRange(shown, range), leads, placements, income })
  const money = (n: number | null) => (n === null ? null : formatMoney(n, currency))
  const each = (n: number | null, what: string) =>
    n === null ? (x.spend ? `No ${what} yet` : "Add the spend to see the cost") : `${money(n)} each`

  const byMonth = new Map(shown.map((r) => [r.periodStart.slice(0, 7), r]))
  const recent = recentMonths(today().slice(0, 7), RECENT)
  const older = [...byMonth.keys()].filter((m) => !recent.includes(m)).sort((a, b) => b.localeCompare(a))
  const months = (all ? [...recent, ...older] : recent).filter((m) => canEdit || byMonth.has(m))
  const changed = (entries: [string, { amount: number; notes: string | null } | null][]) => setChanges((m) => new Map([...m, ...entries]))

  return (
    <section aria-labelledby="ad-spend-h" className="grid gap-4">
      <div>
        <h2 id="ad-spend-h" className="text-section-title text-foreground">
          What you spent and what came back
        </h2>
        <p className="text-body-sm text-muted-foreground">
          {label}, {formatRangeShort(range)}. Each month&apos;s spend is spread evenly over its days.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KpiCard label="You spent" icon={WalletMinimalIcon} value={x.spend ? money(x.spend) : null} emptyText="Not entered" />
        <KpiCard label="Enquiries" icon={UsersIcon} value={formatInt(leads)} comparison={each(x.costPerLead, "enquiries")} />
        <KpiCard
          label="Reached the final stage"
          icon={TrophyIcon}
          value={formatInt(placements)}
          comparison={each(x.costPerPlacement, "results")}
        />
        <KpiCard
          label="Money back"
          icon={HandCoinsIcon}
          value={money(income)}
          comparison={
            x.returnOnSpend === null ? (
              "Payments linked to these enquiries"
            ) : (
              <>
                <b>{x.returnOnSpend.toFixed(2)}×</b> what you spent
              </>
            )
          }
        />
      </div>

      <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-label font-semibold">Spend per month ({currency})</h3>
          {older.length > 0 && (
            <Button
              aria-expanded={all}
              className="cursor-pointer rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setAll(!all)}
            >
              {all ? "Show fewer" : `Show ${older.length} earlier`}
            </Button>
          )}
        </div>
        {months.length > 0 ? (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label="Spend per month">
            {months.map((month) => {
              const entry = byMonth.get(month)
              const body = (
                <>
                  <span className="text-caption text-muted-foreground">{monthLabel(month)}</span>
                  <span
                    className={cn(
                      "truncate font-semibold tabular-nums",
                      !entry && "inline-flex items-center gap-1 font-medium text-primary",
                    )}
                  >
                    {entry ? (
                      money(entry.amount)
                    ) : (
                      <>
                        <PlusIcon aria-hidden className="size-3.5" />
                        Add spend
                      </>
                    )}
                  </span>
                  {entry?.notes && <span className="truncate text-caption text-muted-foreground">{entry.notes}</span>}
                </>
              )
              return (
                <li key={month} className="grid">
                  {canEdit ? (
                    <Button
                      className={cn(
                        TILE,
                        "cursor-pointer transition-colors hover:bg-accent/60",
                        entry ? "border-border" : "border-dashed border-primary/40",
                      )}
                      onClick={() => setEditing(month)}
                    >
                      {body}
                    </Button>
                  ) : (
                    <div className={cn(TILE, "border-border")}>{body}</div>
                  )}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-body-sm text-muted-foreground">No spend entered yet.</p>
        )}
        {canEdit && (
          <AdReportDrop
            platform={platform}
            label={label}
            currency={currency}
            known={byMonth}
            onOther={() => setEditing("")}
            onSaved={(months) => changed(months.map((m) => [m.month, { amount: m.amount, notes: byMonth.get(m.month)?.notes ?? null }]))}
          />
        )}
      </div>
      {editing !== null && (
        <AdSpendDialog
          platform={platform}
          label={label}
          currency={currency}
          month={editing}
          known={byMonth}
          onChanged={(month, entry) => changed([[month, entry]])}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}
