import { and, between, desc, eq, isNull, ne, sql } from "drizzle-orm"
import * as s from "@/db/schema"
import { LEAD_TYPES, PAID_PLATFORM_LABEL } from "@/lib/domain"
import { withActiveOrganisationContextForRender } from "@/lib/organisation-context"
import { reportContext } from "@/lib/page-context"
import { can } from "@/lib/permissions"
import type { SearchParams } from "@/lib/period"
import { getDataMode } from "@/lib/settings"
import { AdSpendSection } from "./ad-spend-section"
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

  return (
    <AdSpendSection
      platform={platform}
      label={PAID_PLATFORM_LABEL[platform]}
      currency={currency}
      range={r}
      rows={rows.map((row) => ({ ...row, amount: Number(row.amount) }))}
      leads={leads}
      placements={placements}
      income={income}
      canEdit={can(ctx.user.role, "targets:manage")}
    />
  )
}
