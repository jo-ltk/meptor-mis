import { Suspense } from "react"
import type { Metadata } from "next"
import { rowsOf } from "@/db/rows"
import { serverEnv } from "@/config/server"
import { inArray, sql } from "drizzle-orm"
import { DownloadIcon, InfoIcon } from "lucide-react"
import { DataFreshness } from "@/components/data-freshness"
import { NoDataEmpty } from "@/components/empty-state"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { HeroFiltersSheet } from "@/components/page-hero-client"
import { PageSkeleton } from "@/components/page-skeleton"
import { PeriodFilter } from "@/components/period-filter"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { clientProfile } from "@/lib/client-profile"
import { formatMonth, formatRangeShort, inRange, monthRange, monthsBetween, today as todayFn } from "@/lib/dates"
import { bdReceived, livePaymentSql } from "@/lib/business-development/received"
import { RecordPaymentButton } from "@/components/business-development/steps"
import { bdOutstanding } from "@/lib/business-development/service"
import { bdAccess } from "@/lib/business-development/access"
import { nextFreeNumber } from "@/lib/business-development/next-step"
import { safeErrorFacts } from "@/lib/db-errors"
import type { IncomeType } from "@/lib/domain"
import { consultantSummary, targetProgress } from "@/lib/reporting/client"
import { formatMoney, formatPct } from "@/lib/format"
import { engineCacheScope, loadEngine } from "@/lib/reporting/load"
import { can } from "@/lib/permissions"
import { first, PRESETS, rangeFromParams, type SearchParams } from "@/lib/period"
import { incomeSummary, unpaidByCurrency, unpaidWhen } from "@/lib/reporting/reports"
import { REPORT_CONTEXT_TTL_MS } from "@/lib/page-context"
import { requestMemo } from "@/lib/request-memo"
import { requirePage } from "@/lib/session"
import { orgRenderContext } from "@/lib/org-render-context"
import { getSettings } from "@/lib/settings"
import { resolveActiveOrganisationForRender, withActiveOrganisationContext } from "@/lib/organisation-context"
import { IncomeCharts, IncomeTable, MonthlyCollected, TargetsCard } from "./income-client"
import { MoneyCards } from "./income-top"
import { bdPaymentRows, combinedPage, incomeQuery, incomeRows, openIncome } from "./income-rows"
import { CombinedCollected, CombinedOutstanding, IncomeKpi, IncomeLiveProvider, WhileIncomePending } from "./income-live"
import { TargetLiveProvider, WhileTargetsPending } from "./target-live"
import { ConsultantsCard, PaymentsCard, TargetReasonsCard } from "./income-extras-client"
import { inTurn } from "@/lib/in-turn"

export const metadata: Metadata = { title: "Income and targets" }

const TITLE = () => (clientProfile(serverEnv) === "recruitment" ? "Income Generation" : "Income and targets")

type Props = { searchParams: Promise<SearchParams> }

/** The filters of the combined list. The two income sections of the client workbook only ever contain their own income types. */
const SECTIONS = {
  all: { label: "All", types: ["candidate", "employer", "hr_service"] as const satisfies readonly IncomeType[] },
  recruitment: { label: "Recruitment", types: ["candidate", "employer"] as const satisfies readonly IncomeType[] },
  hr: { label: "HR Services", types: ["hr_service"] as const satisfies readonly IncomeType[] },
  bd: { label: "Business Development", types: ["candidate", "employer", "hr_service"] as const satisfies readonly IncomeType[] },
}

export default function IncomePage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={2} />}>
      <Content {...props} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const [user, sp] = await Promise.all([requirePage("reports:view"), searchParams])
  const access = await bdAccess(user)
  // Same rule as the Dashboard, Weekly and Monthly MIS: with Business Development off, its payments are in no total.
  const showBdPaid = can(user.role, "bd:view") && access.tabs.length > 0
  const canImport = can(user.role, "imports:manage")
  const asked = first(sp.section)
  const section = asked === "recruitment" || asked === "hr" ? asked : asked === "bd" && showBdPaid ? "bd" : "all"
  const types: readonly IncomeType[] = SECTIONS[section].types
  const query = incomeQuery(sp)
  // Loaded once per read-only request although the page renders in more than one pass (see reportContext / request-memo.ts).
  // Statements on the single pooled socket: BEGIN, set_config, render bundle (settings/dataMode), engine
  // fingerprint, engine batch on a miss, one extra aggregate statement (targets/notes/users/budgets/BD
  // paid), COMMIT. This page used to add settings + dataMode re-reads, a lastImports statement and a
  // whole second transaction for the BD-paid card after the main load.
  const {
    settings,
    today,
    preset,
    range,
    engine: m,
    extra,
    bdPaid,
    userName,
    list,
    open,
    bdList,
    bdMonths,
    months,
  } = await requestMemo(
    "income-page",
    [user.id, user.activeOrganisationId ?? "", JSON.stringify(sp)],
    () =>
      withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => {
        const db = getDb()
        const membership = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
        const bundle = membership ? await orgRenderContext(user.id, membership.organisationId) : null
        const settings = bundle ? bundle.settings : await getSettings(db)
        const dataMode = settings.dataMode
        const today = todayFn(settings.timeZone)
        const { preset, range } = rangeFromParams(sp, today, settings.weekStartDay, settings.fyStartMonth)
        const demoFlag = dataMode === "demo"
        // archived_at arrives with migration 0056; before it nothing can be archived, so the filter is
        // left out (the bundle reports whether the column exists — no probe statement, no failed retry).
        const bdPaidSql = showBdPaid
          ? sql`(SELECT coalesce(json_agg(t), '[]'::json) FROM (
              SELECT currency,
                     coalesce(sum(CASE WHEN reverses_payment_id IS NULL THEN amount_minor ELSE -amount_minor END), 0)::bigint AS "paidMinor",
                     count(*) FILTER (WHERE reverses_payment_id IS NULL)::int AS payments
              FROM bd_payments
              WHERE payment_date BETWEEN ${range.from} AND ${range.to}
              ${bundle?.bdArchiveColumnsReady ? sql`AND ${livePaymentSql("bd_payments")}` : sql``}
              GROUP BY currency ORDER BY currency
            ) t)`
          : sql`'[]'::json`
        const [engine, extraRes] = await inTurn(
          // Same validated history cache as the other report pages (loadEngine cacheScope).
          () => loadEngine(db, {
            today,
            settings,
            dataMode,
            cacheScope: membership ? engineCacheScope(membership.organisationId, membership.role, user.role) : undefined,
          }),
          () => db.execute(sql`
        SELECT
          (SELECT coalesce(json_agg(t), '[]'::json) FROM (
            SELECT id, period_type AS "periodType", period_start AS "periodStart", income_type AS "incomeType",
                   target_amount AS "targetAmount", currency, notes, shortfall_reason AS "shortfallReason", improvement_suggestion AS "improvementSuggestion"
            FROM targets
            WHERE is_demo = ${demoFlag}
            ORDER BY period_start DESC
          ) t) AS targets,
          (SELECT coalesce(json_agg(id), '[]'::json) FROM (
            SELECT id FROM income_entries WHERE is_demo = ${demoFlag} ORDER BY updated_at DESC, id LIMIT 30
          ) t) AS "recentIncome",
          (SELECT coalesce(json_agg(t), '[]'::json) FROM (
            SELECT id, name, banned FROM "user" ORDER BY name ASC
          ) t) AS users,
          (SELECT coalesce(json_agg(t), '[]'::json) FROM (
            SELECT id, consultant_id AS "consultantId", period_start AS "periodStart", currency,
                   budget_amount AS "budgetAmount", feedback, improvement_suggestions AS "improvementSuggestions"
            FROM consultant_budgets
            WHERE is_demo = ${demoFlag}
            ORDER BY period_start DESC
          ) t) AS budgets,
          ${bdPaidSql} AS "bdPaid"
      `),
        )
        type ExtraRow = {
          targets: (typeof s.targets.$inferSelect)[]
          /** The income records changed last. */
          recentIncome: string[]
          users: { id: string; name: string; banned: boolean | null }[]
          budgets: (typeof s.consultantBudgets.$inferSelect)[]
          bdPaid: { currency: string; paidMinor: string | number; payments: number }[] | null
        }
        const row = rowsOf(extraRes)[0] as ExtraRow
        const bdPaid = (row.bdPaid ?? [])
          .map((r) => ({ currency: r.currency, paidMinor: Number(r.paidMinor), payments: Number(r.payments) }))
          .filter((r) => r.paidMinor !== 0 || r.payments > 0)
        const userName = new Map(row.users.map((u) => [u.id, u.name]))
        const found = incomeRows(engine, { range, types, query, recent: row.recentIncome, userName })
        // Business Development payments are part of the same list under "All" and under their own filter.
        const bdFound =
          showBdPaid && (section === "all" || section === "bd")
            ? await bdPaymentRows(db, { range, query })
            : { rows: [], total: 0 }
        const mine = section === "bd" ? { rows: [], total: 0, any: false, others: [] } : found
        const page = combinedPage(mine.rows, bdFound.rows, query)
        const list = { ...mine, rows: page.income, others: [...mine.others, ...page.cut] }
        const bdList = { rows: page.bd, total: bdFound.total }
        // One month per bar, cut to the period so the bars add up to the card above; the last range is the current month.
        const months = monthsBetween(range.from, range.to).map((start) => {
          const whole = monthRange(start)
          return { start, from: whole.from < range.from ? range.from : whole.from, to: whole.to > range.to ? range.to : whole.to }
        })
        const bdMonths = showBdPaid ? await bdReceived(db, [...months, monthRange(today)]) : []
        const sent = new Map([...list.rows, ...list.others].map((r) => [r.id, r]))
        // The reporting engine does not carry notes; the edit dialog needs them.
        if (sent.size)
          for (const { id, notes } of await db
            .select({ id: s.incomeEntries.id, notes: s.incomeEntries.notes })
            .from(s.incomeEntries)
            .where(inArray(s.incomeEntries.id, [...sent.keys()])))
            sent.get(id)!.notes = notes || null
        const open =
          canImport && membership
            ? await openIncome(db, {
                organisationId: membership.organisationId,
                isDemo: demoFlag,
                types,
                basis: { range, asOf: engine.refDate(range) },
              })
            : { entries: [], more: false }
        return { settings, today, preset, range, engine, extra: row, bdPaid, userName, list, open, bdList, bdMonths, months }
      }),
    { ttlMs: REPORT_CONTEXT_TTL_MS },
  )
  const imports = m.lastImports
  const ctx = {
    user,
    sp,
    settings,
    today,
    preset,
    range,
    engine: m,
    imports,
    canImport,
    canExport: can(user.role, "reports:export"),
    canArchive: can(user.role, "records:archive"),
  }
  const sum = incomeSummary(m, ctx.range, section === "all" || section === "bd" ? undefined : types)
  // The base currency comes first everywhere on the page.
  const byCurrency = [...sum.byCurrency].sort(
    (a, b) => Number(b.currency === settings.baseCurrency) - Number(a.currency === settings.baseCurrency),
  )
  const tabHref = (value: string) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(ctx.sp)) if (typeof v === "string" && ["period", "from", "to"].includes(k)) p.set(k, v)
    p.set("section", value)
    return `/dashboard/income?${p}`
  }
  const allTargetRows = extra.targets
  const allUsers = extra.users
  const budgetRows = extra.budgets
  // A banned user stays selectable only where income is already assigned to them, so editing that record never drops the link.
  const assignedIds = new Set(m.income.map((i) => i.consultantId).filter(Boolean) as string[])
  const consultantUsers = allUsers
    .filter((u) => !u.banned || assignedIds.has(u.id))
    .map((u) => ({ id: u.id, name: u.banned ? `${u.name} (inactive)` : u.name }))
  const budgets = budgetRows.map((b) => ({
    id: b.id,
    consultantId: b.consultantId,
    consultant: userName.get(b.consultantId) ?? "Former user",
    periodStart: b.periodStart,
    currency: b.currency,
    budget: b.budgetAmount,
    feedback: b.feedback,
    suggestions: b.improvementSuggestions,
  }))
  const consultants = consultantSummary(
    m,
    budgets.map((b) => ({
      consultantId: b.consultantId,
      consultantName: b.consultant,
      periodStart: b.periodStart,
      currency: b.currency,
      budget: b.budget,
      feedback: b.feedback,
      suggestions: b.suggestions,
    })),
    ctx.range,
  ).map((c) => ({
    consultantId: c.consultantId,
    consultant: userName.get(c.consultantId) ?? c.consultant,
    currency: c.currency,
    collected: c.collected,
    budget: c.budget,
    budgetUsedPct: c.budgetUsedPct,
  }))
  const shownBudgets = budgets.filter((b) => inRange(b.periodStart, ctx.range))
  const progressRows = targetProgress(m, ctx.range)
    .map((p, i) => ({
      ...p,
      id:
        allTargetRows.find(
          (t) =>
            t.periodStart === p.periodStart && t.periodType === p.periodType && t.incomeType === p.incomeType && t.currency === p.currency,
        )?.id ?? String(i),
    }))
  /** The date outstanding is counted at (the engine's own). */
  const asOf = m.refDate(ctx.range)
  // BD paid payments are a separate ledger from recruitment income, so they never entered the KPI above
  // and staff read "Collected" as all money in. Show them here, per currency, with the combined total.
  // (Loaded in the main aggregate statement above; bdPaid is empty without bd:view.)
  // The combined total is ALL income of the currency, whichever section is open: with this section's income only, the same page showed two
  // different "combined" totals on its two tabs, and neither matched the Dashboard, Weekly and Monthly MIS once HR services had income.
  const owed = showBdPaid
    ? await bdOutstanding([ctx.range.to]).then(
        ([x]) => x,
        (e: unknown) => {
          console.error("[income] BD outstanding:", safeErrorFacts(e))
          return null
        },
      )
    : null
  const unpaid = unpaidByCurrency(m, asOf, owed)
  const unpaidLabel = `Outstanding ${unpaidWhen(m, ctx.range)}`
  const combinedCurrencies = [
    ...new Set([
      ...m.currencies().filter((c) => m.collected(ctx.range, null, c) !== 0),
      ...bdPaid.map((b) => b.currency),
      ...unpaid.filter((x) => x.all !== 0).map((x) => x.currency),
    ]),
  ]
  const combined = combinedCurrencies.map((currency) => {
    const b = bdPaid.find((x) => x.currency === currency)
    return { currency, own: m.collected(ctx.range, null, currency), paid: (b?.paidMinor ?? 0) / 100, payments: b?.payments ?? 0, unpaid: unpaid.find((x) => x.currency === currency) }
  })
  const bdPaidCard = showBdPaid && combined.length ? (
    <Card>
      <CardHeader>
        <CardTitle>Business Development payments received</CardTitle>
        <CardDescription>
          Paid BD invoice payments by payment date in this period, reversals taken off. The total on the right adds recruitment, HR services
          and Business Development. Outstanding is money billed and not paid, whenever it was billed.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Currency</TableHead>
              <TableHead className="text-right">BD paid</TableHead>
              <TableHead className="text-right">Payments</TableHead>
              <TableHead className="text-right">Combined collected (recruitment + HR + BD)</TableHead>
              {owed && <TableHead className="text-right">BD {unpaidLabel.toLowerCase()}</TableHead>}
              {owed && <TableHead className="text-right">{unpaidLabel} (recruitment + HR + BD)</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {combined.map((b) => {
              return (
                <TableRow key={b.currency}>
                  <TableCell className="font-medium">{b.currency}</TableCell>
                  <TableCell className="text-right font-medium">{formatMoney(b.paid, b.currency)}</TableCell>
                  <TableCell className="text-right">{b.payments.toLocaleString("en-IN")}</TableCell>
                  <TableCell className="text-right font-medium">
                    <CombinedCollected
                      server={{ proposed: 0, expected: 0, outstanding: 0, collected: b.own }}
                      currency={b.currency}
                      bdPaid={b.paid}
                    />
                  </TableCell>
                  {owed && <TableCell className="text-right">{formatMoney(b.unpaid?.bd ?? 0, b.currency)}</TableCell>}
                  {owed && (
                    <TableCell className="text-right font-medium">
                      <CombinedOutstanding
                        server={{ proposed: 0, expected: 0, collected: 0, outstanding: b.unpaid?.own ?? 0 }}
                        currency={b.currency}
                        bdUnpaid={b.unpaid?.bd ?? 0}
                      />
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  ) : null
  const hasData = m.income.length > 0 || allTargetRows.length > 0

  // The four cards count every source, whatever the filter.
  const thisMonth = monthRange(ctx.today)
  const base = settings.baseCurrency
  const bdIn = (i: number, currency: string) => (bdMonths[i]?.find((x) => x.currency === currency)?.minor ?? 0) / 100
  const moneyCurrencies = [...new Set([base, ...combinedCurrencies, ...months.flatMap((_, i) => (bdMonths[i] ?? []).map((x) => x.currency))])]
  const add = (a: number, b: number) => Math.round((a + b) * 100) / 100
  const collectedIn = (r: { from: string; to: string }, kinds: readonly IncomeType[], currency: string) =>
    kinds.reduce((total, t) => add(total, m.collected(r, t, currency)), 0)
  const totals = moneyCurrencies.map((currency) => ({
    currency,
    recruitment: collectedIn(ctx.range, SECTIONS.recruitment.types, currency),
    hr: collectedIn(ctx.range, SECTIONS.hr.types, currency),
    own: m.collected(ctx.range, null, currency),
    bd: (bdPaid.find((x) => x.currency === currency)?.paidMinor ?? 0) / 100,
    unpaidOwn: unpaid.find((x) => x.currency === currency)?.own ?? 0,
    unpaidBd: unpaid.find((x) => x.currency === currency)?.bd ?? 0,
    proposed: m.byStatus("proposed", ctx.range, null, currency),
    expected: m.byStatus("expected", ctx.range, null, currency),
    monthOwn: m.collected(thisMonth, null, currency),
    monthBd: bdIn(months.length, currency),
  }))
  const monthly = months.map((mr, i) => {
    const row: Record<string, string | number> = { label: formatMonth(mr.start) }
    for (const c of moneyCurrencies) {
      row[`income_${c}`] = collectedIn(mr, types, c)
      row[`bd_${c}`] = bdIn(i, c)
    }
    return row
  })
  const series = [
    ...(section === "bd" ? [] : [{ key: "income" as const, label: section === "all" ? "Recruitment + HR" : SECTIONS[section].label }]),
    ...(showBdPaid && (section === "all" || section === "bd") ? [{ key: "bd" as const, label: "Business Development" }] : []),
  ]

  const periodName = formatRangeShort(ctx.range)
  const periodLabel = PRESETS.find((p) => p.value === ctx.preset)?.label ?? "Custom dates"

  // Every goal, whichever filter the list is on, so the card at the top and the goals list always agree.
  const shownTargetData = allTargetRows.map((t) => ({
    id: t.id,
    periodType: t.periodType,
    periodStart: t.periodStart,
    incomeType: t.incomeType,
    currency: t.currency,
    amount: Number(t.targetAmount),
    notes: t.notes,
  }))

  const canSetTargets = can(ctx.user.role, "targets:manage")
  const nextId = ctx.canImport ? nextFreeNumber(m.income.map((i) => i.externalId ?? ""), ctx.today, "INC") : ""
  const goals = shownTargetData.filter((t) => t.currency === base && inRange(t.periodStart, ctx.range))
  const financeBd = access.can.finance
  const emptyHint =
    section === "bd"
      ? "Money shows here after a payment is recorded on a Business Development invoice."
      : ctx.canImport
        ? "Someone will pay you? Press Add income record. Someone paid you? Press Add money."
        : "Records appear here once your manager adds them. Try a longer period above."

  const periodFilter = <PeriodFilter preset={ctx.preset} range={ctx.range} weekStartsOn={ctx.settings.weekStartDay} />
  // Business Development money is added on its own invoices; the menu is not the only way there.
  const bdPaymentsHref = access.tabs.find((t) => t.href === "/dashboard/payments")?.href
  return (
    <PageContainer>
      {/* One block: straight in the page's flex column, cards were squeezed and cut off on this long page. */}
      <div className="grid min-w-0 grid-cols-1 gap-4 md:gap-5">
      <PageHero
        title={TITLE()}
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />
            <HeroChip label={periodLabel} value={periodName} />
          </>
        }
      />
      <TargetLiveProvider data={shownTargetData}>
        <IncomeLiveProvider key={section} data={[...list.rows, ...list.others]} basis={{ range: ctx.range, asOf }}>
          {/* Phones: one row. The period moves into a sheet; the chip above names the period in use. */}
          <div className="flex items-center justify-end gap-2">
            <div className="hidden md:block">{periodFilter}</div>
            <HeroFiltersSheet className="h-10 md:hidden">{periodFilter}</HeroFiltersSheet>
            {ctx.canExport && hasData && section !== "bd" && (
              <Button
                variant="outline"
                className="max-md:h-10"
                nativeButton={false}
                render={
                  <a
                    href={`/api/exports/income?format=xlsx${section === "all" ? "" : `&section=${section}`}`}
                    aria-label="Export Excel"
                  />
                }
              >
                <DownloadIcon />
                <span className="max-md:hidden">Export Excel</span>
                <span className="md:hidden">Excel</span>
              </Button>
            )}
          </div>
          <MoneyCards
            totals={totals}
            withBd={showBdPaid}
            bdUnpaidMissing={showBdPaid && !owed}
            monthName={formatMonth(ctx.today)}
            target={m.target(ctx.range, null, base)}
            goals={goals}
            canSetGoals={canSetTargets}
          />
          <LinkTabs
            value={section}
            label="Show money from"
            items={(Object.keys(SECTIONS) as (keyof typeof SECTIONS)[])
              .filter((k) => k !== "bd" || showBdPaid)
              .map((k) => ({ value: k, label: SECTIONS[k].label, href: tabHref(k) }))}
          />
          {/* Its Add button is what fills an empty workspace, so the list shows before any income exists. */}
          {hasData || ctx.canImport ? (
            <IncomeTable
              key={section}
              data={list.rows}
              total={list.total}
              any={list.any}
              query={query}
              canManage={ctx.canImport && section !== "bd"}
              canDelete={can(ctx.user.role, "records:archive")}
              add={first(ctx.sp.add) === "1"}
              currencies={ctx.settings.currencies}
              consultants={consultantUsers}
              allowedTypes={types}
              nextId={nextId}
              bd={bdList.rows}
              bdTotal={bdList.total}
              bdAny={(section === "all" || section === "bd") && bdPaid.length > 0}
              bdHref={section === "all" || section === "bd" ? bdPaymentsHref : undefined}
              emptyHint={emptyHint}
              money={
                section === "bd" ? (
                  financeBd ? (
                    <RecordPaymentButton />
                  ) : undefined
                ) : ctx.canImport ? (
                  <PaymentsCard entries={open.entries} more={open.more} types={types} today={ctx.today} className="max-sm:h-10 max-sm:w-full" />
                ) : undefined
              }
            />
          ) : bdList.rows.length ? (
            <IncomeTable key={section} data={[]} total={0} any={false} query={query} bd={bdList.rows} bdTotal={bdList.total} bdAny />
          ) : (
            <NoDataEmpty canImport={false} what="income records" />
          )}

          <MonthlyCollected data={monthly} currencies={moneyCurrencies} base={base} series={series} />

          <div id="goals" className="grid min-w-0 scroll-mt-20 gap-4">
            <TargetsCard
              key={section}
              allowedTypes={SECTIONS.all.types}
              canManage={canSetTargets}
              currencies={ctx.settings.currencies}
              today={ctx.today}
              data={shownTargetData}
            />
            <TargetReasonsCard canManage={canSetTargets} rows={progressRows} />
          </div>
          {(section === "hr" || section === "all") && (
            <ConsultantsCard
              canManage={canSetTargets}
              summary={consultants}
              budgets={shownBudgets}
              consultants={consultantUsers}
              currencies={ctx.settings.currencies}
              defaultMonth={ctx.range.to.slice(0, 7)}
            />
          )}

          {(hasData || bdPaidCard) && section !== "bd" && (
            <section aria-label="More detail" className="grid min-w-0 gap-4">
              <h2 className="text-title">More detail: recruitment and HR services</h2>
              {sum.byCurrency.length > 1 && (
                <Alert variant="info">
                  <InfoIcon />
                  <AlertDescription>
                    Amounts in {sum.currencies.join(", ")} are never added together. A combined total is only shown where Settings holds a
                    verified exchange rate.
                  </AlertDescription>
                </Alert>
              )}
              {byCurrency.length > 0 && (
                <div className={byCurrency.length > 1 ? "grid gap-4 *:min-w-0 lg:grid-cols-2" : "grid *:min-w-0"}>
                  {byCurrency.map((c) => (
                    <IncomeKpi
                      key={c.currency}
                      server={{ proposed: c.proposed, expected: c.expected, outstanding: c.outstanding, collected: c.collected }}
                      currency={c.currency}
                      target={c.target}
                      scope={section === "hr" ? "HR services" : section === "recruitment" ? "recruitment" : "recruitment and HR"}
                    />
                  ))}
                </div>
              )}
              {hasData && sum.currencies.length > 0 && (
                <IncomeCharts monthly={sum.monthly} weekly={sum.weekly} currencies={sum.currencies} base={ctx.settings.baseCurrency} />
              )}
              {byCurrency.map((c) => (
                <Card key={c.currency}>
                  <CardHeader>
                    <CardTitle>Income by type ({c.currency})</CardTitle>
                    <CardDescription>
                      Reached = got (by payment date) ÷ goal for the period. Billed money does not count until it is paid.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Income type</TableHead>
                          <TableHead className="text-right">Got</TableHead>
                          <TableHead className="text-right">Billed</TableHead>
                          <TableHead className="text-right">Goal</TableHead>
                          <TableHead className="text-right">Reached</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {c.byType.map((t) => (
                          <TableRow key={t.type}>
                            <TableCell className="font-medium">{t.label}</TableCell>
                            <TableCell className="text-right font-medium">
                              <WhileIncomePending fallback="…">{formatMoney(t.collected, c.currency)}</WhileIncomePending>
                            </TableCell>
                            <TableCell className="text-right">
                              <WhileIncomePending fallback="…">{formatMoney(t.invoiced, c.currency)}</WhileIncomePending>
                            </TableCell>
                            <TableCell className="text-right">
                              <WhileTargetsPending fallback="…">
                                {t.target ? formatMoney(t.target, c.currency) : <span className="text-muted-foreground">Not set</span>}
                              </WhileTargetsPending>
                            </TableCell>
                            <TableCell className="text-right">
                              <WhileTargetsPending fallback="…">
                                <WhileIncomePending fallback="…">{formatPct(t.achievement)}</WhileIncomePending>
                              </WhileTargetsPending>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              ))}
              {bdPaidCard}
            </section>
          )}
          {section === "bd" && bdPaidCard}
        </IncomeLiveProvider>
      </TargetLiveProvider>
      </div>
    </PageContainer>
  )
}
