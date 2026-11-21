import { Suspense } from "react"
import type { Metadata } from "next"
import { desc } from "drizzle-orm"
import { DownloadIcon, InfoIcon, WalletIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { DataFreshness } from "@/components/data-freshness"
import { NoDataEmpty } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { PeriodFilter } from "@/components/period-filter"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { formatRangeShort, inRange } from "@/lib/dates"
import { formatMoney, formatPct } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { can } from "@/lib/permissions"
import { PRESETS, type SearchParams } from "@/lib/period"
import { incomeSummary } from "@/lib/reporting/reports"
import { withUserContext } from "@/db/rls"
import { IncomeCharts, IncomeTable, TargetsCard, type IncomeRow } from "./income-client"

export const metadata: Metadata = { title: "Income and targets" }

type Props = { searchParams: Promise<SearchParams> }

export default function IncomePage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={2} />}>
      <Content {...props} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const ctx = await reportContext(searchParams)
  const m = ctx.engine
  const sum = incomeSummary(m, ctx.range)
  const targetRows = await withUserContext(ctx.user.id, () => getDb().select().from(s.targets).orderBy(desc(s.targets.periodStart)))
  const leadExt = new Map(m.leads.map((l) => [l.id, l.externalId ?? l.name]))
  const rows: IncomeRow[] = m.income
    .filter((i) => inRange(i.incomeDate, ctx.range) || m.paymentsOf(i.id).some((p) => inRange(p.date, ctx.range)) || inRange(i.invoiceDate, ctx.range))
    .map((i) => {
      const pays = m.paymentsOf(i.id)
      return {
        id: i.id,
        externalId: i.externalId ?? i.id.slice(0, 8),
        incomeDate: i.incomeDate,
        type: i.type,
        status: i.status,
        amount: i.amount,
        currency: i.currency,
        invoiceDate: i.invoiceDate,
        paid: Math.round(pays.reduce((a, p) => a + p.amount, 0) * 100) / 100,
        lastPayment: pays.map((p) => p.date).sort().at(-1) ?? null,
        related: i.relatedLeadId ? (leadExt.get(i.relatedLeadId) ?? null) : null,
      }
    })
  const hasData = m.income.length > 0 || targetRows.length > 0

  const periodName = formatRangeShort(ctx.range)
  const periodLabel = PRESETS.find((p) => p.value === ctx.preset)?.label ?? "Custom dates"

  return (
    <PageContainer>
      <PageHero
        eyebrow={periodName}
        title="Income and targets"
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} />
            <HeroChip label="Period" value={periodLabel} />
            {sum.currencies.length > 0 && <HeroChip label={sum.currencies.length > 1 ? "Currencies" : "Currency"} value={sum.currencies.join(" · ")} />}
          </>
        }
        filters={<PeriodFilter preset={ctx.preset} range={ctx.range} weekStartsOn={ctx.settings.weekStartDay} />}
        action={
          ctx.canExport && hasData ? (
            // eslint-disable-next-line @next/next/no-html-link-for-pages -- file download from an API route, not page navigation
            <Button nativeButton={false} size="lg" render={<a href="/api/exports/income?format=xlsx" />}>
              <DownloadIcon />
              Export Excel
            </Button>
          ) : undefined
        }
      />
      {!hasData ? (
        <><NoDataEmpty canImport={ctx.canImport} what="income records" />{ctx.canImport&&<IncomeTable data={[]} canManage currencies={ctx.settings.currencies}/>}</>
      ) : (
        <>
          <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
            Collected income is counted on the actual payment date. Expected, proposed and invoiced amounts are shown separately and never counted as collected. Each currency is reported on its own.
          </p>
          {sum.byCurrency.length > 1 && (
            <Alert variant="info">
              <InfoIcon />
              <AlertDescription>
                Amounts in {sum.currencies.join(", ")} are never added together. A combined total is only shown where Settings holds a verified exchange rate.
              </AlertDescription>
            </Alert>
          )}
          {sum.byCurrency.map((c) => (
            <section key={c.currency} aria-label={`Income in ${c.currency}`} className="grid gap-4 *:min-w-0 xl:grid-cols-3">
              <KpiCard
                label={`Collected income (${c.currency})`}
                icon={WalletIcon}
                meta="By payment date"
                value={formatMoney(c.collected, c.currency)}
                comparison={
                  c.target ? (
                    <>
                      <b>{formatPct(c.achievement)}</b> of target{c.shortfall ? <> · shortfall <b>{formatMoney(c.shortfall, c.currency)}</b></> : null}
                    </>
                  ) : (
                    "No target set for this period"
                  )
                }
                target={c.target ? { actual: c.collected, target: c.target, format: (n) => formatMoney(n, c.currency, { compact: true }) } : null}
                footer={[
                  { label: "Outstanding", value: formatMoney(c.outstanding, c.currency) },
                  { label: "Proposed", value: formatMoney(c.proposed, c.currency) },
                  { label: "Expected", value: formatMoney(c.expected, c.currency) },
                ]}
                footerInset
              />
              <Card className="xl:col-span-2">
                <CardHeader>
                  <CardTitle>Income by type ({c.currency})</CardTitle>
                  <CardDescription>Collected and invoiced in the period against each income type&apos;s target</CardDescription>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Income type</TableHead>
                        <TableHead className="text-right">Collected</TableHead>
                        <TableHead className="text-right">Invoiced</TableHead>
                        <TableHead className="text-right">Target</TableHead>
                        <TableHead className="text-right">Achieved</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {c.byType.map((t) => (
                        <TableRow key={t.type}>
                          <TableCell className="font-medium">{t.label}</TableCell>
                          <TableCell className="text-right font-semibold">{formatMoney(t.collected, c.currency)}</TableCell>
                          <TableCell className="text-right">{formatMoney(t.invoiced, c.currency)}</TableCell>
                          <TableCell className="text-right">{t.target ? formatMoney(t.target, c.currency) : <span className="text-muted-foreground">Not set</span>}</TableCell>
                          <TableCell className="text-right">{formatPct(t.achievement)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </section>
          ))}
          <IncomeCharts monthly={sum.monthly} weekly={sum.weekly} currencies={sum.currencies} base={ctx.settings.baseCurrency} />
          <Card>
            <CardHeader>
              <CardTitle className="text-section-title">Income records</CardTitle>
              <CardDescription>Records dated, invoiced or paid in the period. Multiple payments per record are supported.</CardDescription>
            </CardHeader>
            <CardContent>
              <IncomeTable data={rows} canManage={ctx.canImport} currencies={ctx.settings.currencies} />
            </CardContent>
          </Card>
          <TargetsCard
            canManage={can(ctx.user.role, "targets:manage")}
            currencies={ctx.settings.currencies}
            data={targetRows.map((t) => ({ id: t.id, periodType: t.periodType, periodStart: t.periodStart, incomeType: t.incomeType, currency: t.currency, amount: Number(t.targetAmount), notes: t.notes }))}
          />
        </>
      )}
    </PageContainer>
  )
}
