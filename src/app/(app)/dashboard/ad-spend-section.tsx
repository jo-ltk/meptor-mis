"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { WalletMinimalIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { adMetrics, spendInRange } from "@/lib/ads/spend"
import { applySpendChanges, pendingSpendChanges, type SpendChanges, type SpendEntry } from "@/lib/ads/spend-changes"
import { formatRangeShort, type Range } from "@/lib/dates"
import { formatInt, formatMoney } from "@/lib/format"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { AdSpendEditor } from "./ad-spend-editor"

/**
 * The spend figures and their editor. Worked out here from the monthly entries, so a saved or deleted month changes the figures at once
 * instead of when the page has been read again.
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

  const x = adMetrics({ spend: spendInRange(shown, range), leads, placements, income })
  const money = (n: number | null) => (n === null ? null : formatMoney(n, currency))
  const noSpend = x.spend === 0

  return (
    <section aria-labelledby="ad-spend-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ad-spend-h" className="text-section-title text-foreground">
            Spend and return
          </h2>
          <p className="text-body-sm text-muted-foreground">
            {label}, all lead types, {formatRangeShort(range)}.{" "}
            {noSpend
              ? canEdit
                ? "Enter your monthly spend to see cost per lead and return."
                : "No spend entered for this period yet."
              : "Monthly spend is spread evenly over the days of each month."}
          </p>
        </div>
        {canEdit && (
          <AdSpendEditor
            platform={platform}
            label={label}
            currency={currency}
            rows={shown}
            onChanged={(month, entry) => setChanges((m) => new Map(m).set(month, entry))}
          />
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KpiCard
          label="Ad spend"
          icon={WalletMinimalIcon}
          value={noSpend ? null : money(x.spend)}
          emptyText="Not entered"
          comparison={<>Entered by hand</>}
        />
        <KpiCard
          label="Cost per lead"
          value={money(x.costPerLead)}
          emptyText={noSpend ? "Needs spend" : "No leads"}
          comparison={<>Spend ÷ {formatInt(leads)} leads</>}
        />
        <KpiCard
          label="Cost per placement"
          value={money(x.costPerPlacement)}
          emptyText={noSpend ? "Needs spend" : "No placements"}
          comparison={<>Spend ÷ {formatInt(placements)} reached the final stage</>}
        />
        <KpiCard
          label="Return on spend"
          value={x.returnOnSpend === null ? null : `${x.returnOnSpend.toFixed(2)}×`}
          emptyText={noSpend ? "Needs spend" : "No income yet"}
          comparison={<>{formatMoney(income, currency)} collected ÷ spend</>}
        />
      </div>
    </section>
  )
}
