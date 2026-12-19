import { and, between, desc, eq, isNull, ne, sql } from "drizzle-orm"
import { WalletMinimalIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import * as s from "@/db/schema"
import { adMetrics, spendInRange } from "@/lib/ads/spend"
import { formatRangeShort } from "@/lib/dates"
import { LEAD_TYPES, PAID_PLATFORM_LABEL } from "@/lib/domain"
import { formatInt, formatMoney } from "@/lib/format"
import { withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { reportContext } from "@/lib/page-context"
import { can } from "@/lib/permissions"
import type { SearchParams } from "@/lib/period"
import { getDataMode } from "@/lib/settings"
import { AdSpendEditor } from "./ad-spend-editor"
import type { AdsPlatform } from "./ads-module"

/**
 * Spend and return for one ad platform over the chosen period, across all lead types. Spend is entered by hand per month
 * (no ad-platform API); income is collected payments on income entries linked to this platform's leads.
 */
export async function AdSpendPanel({ platform, searchParams }: { platform: AdsPlatform; searchParams: Promise<SearchParams> }) {
  const ctx = await reportContext(searchParams, { platform })
  const m = ctx.engine,
    r = ctx.range
  const currency = ctx.settings.baseCurrency
  const label = PAID_PLATFORM_LABEL[platform]

  let leads = 0,
    placements = 0
  for (const type of LEAD_TYPES) {
    leads += m.enquiries(r, { type, platform }).length
    const won = m.wonStage(type)
    if (won) placements += m.reached(r, won, { type, platform }).length
  }

  const { rows, income } = await withActiveOrganisationContextForRender(ctx.user.id, ctx.user.activeOrganisationId, async (tx) => {
    const [demo, rows] = await Promise.all([
      getDataMode(tx).then((mode) => mode === "demo"),
      tx
        .select({ id: s.adSpend.id, periodStart: s.adSpend.periodStart, amount: s.adSpend.amount, notes: s.adSpend.notes })
        .from(s.adSpend)
        .where(and(eq(s.adSpend.platform, platform), eq(s.adSpend.currency, currency)))
        .orderBy(desc(s.adSpend.periodStart)),
    ])
    const [inc] = await tx
      .select({ total: sql<string>`coalesce(sum(${s.incomePayments.amount}), 0)` })
      .from(s.incomePayments)
      .innerJoin(s.incomeEntries, eq(s.incomeEntries.id, s.incomePayments.incomeEntryId))
      .innerJoin(s.leads, eq(s.leads.id, s.incomeEntries.relatedLeadId))
      .where(
        and(
          eq(s.leads.platform, platform),
          eq(s.leads.isDemo, demo),
          isNull(s.leads.archivedAt),
          ne(s.incomeEntries.status, "cancelled"),
          eq(s.incomeEntries.isDemo, demo),
          eq(s.incomePayments.currency, currency),
          between(s.incomePayments.paymentDate, r.from, r.to),
        ),
      )
    return { rows, income: Number(inc?.total ?? 0) }
  })

  const x = adMetrics({ spend: spendInRange(rows, r), leads, placements, income })
  const money = (n: number | null) => (n === null ? null : formatMoney(n, currency))
  const canEdit = can(ctx.user.role, "targets:manage")
  const noSpend = x.spend === 0

  return (
    <section aria-labelledby="ad-spend-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ad-spend-h" className="text-section-title text-foreground">
            Spend and return
          </h2>
          <p className="text-body-sm text-muted-foreground">
            {label}, all lead types, {formatRangeShort(r)}.{" "}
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
            rows={rows.map((row) => ({ ...row, amount: Number(row.amount) }))}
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
