import { Suspense } from "react"
import type { Metadata } from "next"
import { asc, desc, eq } from "drizzle-orm"
import { DownloadIcon, InfoIcon, WalletIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { DataFreshness } from "@/components/data-freshness"
import { EmptyState, NoDataEmpty } from "@/components/empty-state"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { PeriodFilter } from "@/components/period-filter"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getDb } from "@/db"
import * as s from "@/db/schema"
import { clientProfile } from "@/lib/client-profile"
import { formatRangeShort, inRange } from "@/lib/dates"
import { INCOME_TYPE_LABEL, type IncomeType } from "@/lib/domain"
import { consultantSummary, targetProgress } from "@/lib/reporting/client"
import { formatMoney, formatPct } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { can } from "@/lib/permissions"
import { first, PRESETS, type SearchParams } from "@/lib/period"
import { incomeSummary } from "@/lib/reporting/reports"
import { withUserContext } from "@/db/rls"
import { IncomeCharts, IncomeTable, TargetsCard, type IncomeRow } from "./income-client"
import { ConsultantsCard, PaymentsCard, TargetReasonsCard } from "./income-extras-client"

export const metadata: Metadata = { title: "Income and targets" }

const TITLE = () => (clientProfile() === "recruitment" ? "Income Generation" : "Income and targets")

type Props = { searchParams: Promise<SearchParams> }

/** The client workbook has two income sections; each one only ever contains its own income types. */
const SECTIONS = {
  recruitment: { label: "Recruitment Income", types: ["candidate", "employer"] as const satisfies readonly IncomeType[] },
  hr: { label: "HR Service Income", types: ["hr_service"] as const satisfies readonly IncomeType[] },
}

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
  const section = first(ctx.sp.section) === "hr" ? "hr" : "recruitment"
  const types: readonly IncomeType[] = SECTIONS[section].types
  const sum = incomeSummary(m, ctx.range, types)
  const tabHref = (value: string) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(ctx.sp)) if (typeof v === "string" && k !== "section") p.set(k, v)
    p.set("section", value)
    return `/income?${p}`
  }
  // A target for "all income" belongs to both sections; typed targets only to their own.
  const inSection = (t: string) => t === "all" || (types as readonly string[]).includes(t)
  const allTargetRows = await withUserContext(ctx.user.id, () => getDb().select().from(s.targets).orderBy(desc(s.targets.periodStart)))
  const targetRows = allTargetRows.filter((t) => inSection(t.incomeType))
  const [allUsers, budgetRows] = await withUserContext(ctx.user.id, async () => {
    const db = getDb()
    return Promise.all([
      db.select({ id: s.user.id, name: s.user.name, banned: s.user.banned }).from(s.user).orderBy(asc(s.user.name)),
      db.select().from(s.consultantBudgets).where(eq(s.consultantBudgets.isDemo, ctx.settings.dataMode === "demo")).orderBy(desc(s.consultantBudgets.periodStart)),
    ])
  })
  // A banned user stays selectable only where income is already assigned to them, so editing that record never drops the link.
  const assignedIds = new Set(m.income.map((i) => i.consultantId).filter(Boolean) as string[])
  const consultantUsers = allUsers.filter((u) => !u.banned || assignedIds.has(u.id)).map((u) => ({ id: u.id, name: u.banned ? `${u.name} (inactive)` : u.name }))
  const userName = new Map(allUsers.map((u) => [u.id, u.name]))
  const budgets = budgetRows.map((b) => ({ id: b.id, consultantId: b.consultantId, consultant: userName.get(b.consultantId) ?? "Former user", periodStart: b.periodStart, currency: b.currency, budget: b.budgetAmount, feedback: b.feedback, suggestions: b.improvementSuggestions }))
  const consultants = consultantSummary(m, budgets.map((b) => ({ consultantId: b.consultantId, consultantName: b.consultant, periodStart: b.periodStart, currency: b.currency, budget: b.budget, feedback: b.feedback, suggestions: b.suggestions })), ctx.range).map((c) => ({ consultantId: c.consultantId, consultant: userName.get(c.consultantId) ?? c.consultant, currency: c.currency, collected: c.collected, budget: c.budget, budgetUsedPct: c.budgetUsedPct }))
  const shownBudgets = budgets.filter((b) => inRange(b.periodStart, ctx.range))
  const leadExt = new Map(m.leads.map((l) => [l.id, l.externalId ?? l.name]))
  const consultantOf = new Map(m.income.map((i) => [i.id, i.consultantId ?? null]))
  const progressRows = targetProgress(m, ctx.range).filter((p) => inSection(p.incomeType)).map((p, i) => ({ ...p, id: targetRows.find((t) => t.periodStart === p.periodStart && t.periodType === p.periodType && t.incomeType === p.incomeType && t.currency === p.currency)?.id ?? String(i) }))
  const openIncome = m.income
    .filter((i) => i.status !== "cancelled" && types.includes(i.type))
    .map((i) => ({ id: i.id, externalId: i.externalId ?? i.id.slice(0, 8), typeLabel: INCOME_TYPE_LABEL[i.type], currency: i.currency, amount: i.amount, paid: Math.round(m.paymentsOf(i.id).reduce((a, p) => a + p.amount, 0) * 100) / 100, related: i.relatedLeadId ? (leadExt.get(i.relatedLeadId) ?? null) : null }))
    .filter((i) => i.amount - i.paid > 0.004)
  const rows: IncomeRow[] = m.income
    .filter((i) => types.includes(i.type))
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
        consultantId: consultantOf.get(i.id) ?? null,
        consultant: consultantOf.get(i.id) ? (userName.get(consultantOf.get(i.id)!) ?? null) : null,
      }
    })
  const hasData = m.income.length > 0 || targetRows.length > 0

  const periodName = formatRangeShort(ctx.range)
  const periodLabel = PRESETS.find((p) => p.value === ctx.preset)?.label ?? "Custom dates"

  return (
    <PageContainer>
      <PageHero
        eyebrow={periodName}
        title={TITLE()}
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
            <Button nativeButton={false} size="lg" render={<a href={`/api/exports/income?format=xlsx&section=${section}`} />}>
              <DownloadIcon />
              Export Excel
            </Button>
          ) : undefined
        }
      />
      {!hasData ? (
        <><NoDataEmpty canImport={ctx.canImport} what="income records" />{ctx.canImport&&<IncomeTable data={[]} canManage currencies={ctx.settings.currencies} consultants={consultantUsers} allowedTypes={types}/>}</>
      ) : (
        <>
          <LinkTabs
            value={section}
            label="Income sections"
            items={(Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]).map((k) => ({ value: k, label: SECTIONS[k].label, href: tabHref(k) }))}
          />
          <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
            {section === "hr"
              ? "Company income for HR services: income records with their payment details, the consultant budgets, feedback and suggestions. "
              : "Candidate and employer recruitment income: income and invoice dates, payments, targets, and the reasons and suggestions behind any shortfall. "}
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
          {sum.byCurrency.length === 0 && <EmptyState title={`No ${SECTIONS[section].label} yet`} description="Add an income record below, or import income from Excel." />}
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
              <CardTitle className="text-section-title">{section === "hr" ? "Company income and payment details" : "Candidate and employer income"}</CardTitle>
              <CardDescription>Records dated, invoiced or paid in the period. Multiple payments per record are supported.</CardDescription>
              {ctx.canImport && (
                <CardAction>
                  <PaymentsCard entries={openIncome} today={ctx.today} />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              <IncomeTable key={section} data={rows} canManage={ctx.canImport} currencies={ctx.settings.currencies} consultants={consultantUsers} allowedTypes={types} />
            </CardContent>
          </Card>
          <TargetReasonsCard canManage={can(ctx.user.role, "targets:manage")} rows={progressRows} />
          {section === "hr" && <ConsultantsCard
            canManage={can(ctx.user.role, "targets:manage")}
            summary={consultants}
            budgets={shownBudgets}
            consultants={consultantUsers}
            currencies={ctx.settings.currencies}
            defaultMonth={ctx.range.to.slice(0, 7)}
          />}
          <TargetsCard
            key={section}
            allowedTypes={types}
            canManage={can(ctx.user.role, "targets:manage")}
            currencies={ctx.settings.currencies}
            data={targetRows.map((t) => ({ id: t.id, periodType: t.periodType, periodStart: t.periodStart, incomeType: t.incomeType, currency: t.currency, amount: Number(t.targetAmount), notes: t.notes }))}
          />
        </>
      )}
    </PageContainer>
  )
}
