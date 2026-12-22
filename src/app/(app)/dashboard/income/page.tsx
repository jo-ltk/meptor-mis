import { Suspense } from "react"
import type { Metadata } from "next"
import { sql } from "drizzle-orm"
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
import { formatRangeShort, inRange, today as todayFn } from "@/lib/dates"
import { INCOME_TYPE_LABEL, type IncomeType } from "@/lib/domain"
import { consultantSummary, targetProgress } from "@/lib/reporting/client"
import { formatMoney, formatPct } from "@/lib/format"
import { engineCacheScope, loadEngine } from "@/lib/reporting/load"
import { can } from "@/lib/permissions"
import { first, PRESETS, rangeFromParams, type SearchParams } from "@/lib/period"
import { incomeSummary } from "@/lib/reporting/reports"
import { REPORT_CONTEXT_TTL_MS } from "@/lib/page-context"
import { requestMemo } from "@/lib/request-memo"
import { requirePage } from "@/lib/session"
import { orgRenderContext } from "@/lib/org-render-context"
import { getSettings } from "@/lib/settings"
import { resolveActiveOrganisationForRender, withActiveOrganisationContext } from "@/lib/organisation-context"
import { IncomeCharts, IncomeTable, TargetsCard, type IncomeRow } from "./income-client"
import { TargetLiveProvider, WhileTargetsPending } from "./target-live"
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
  const [user, sp] = await Promise.all([requirePage("reports:view"), searchParams])
  const showBdPaid = can(user.role, "bd:view")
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
              ${bundle?.bdArchiveColumnsReady ? sql`AND archived_at IS NULL` : sql``}
              GROUP BY currency ORDER BY currency
            ) t)`
          : sql`'[]'::json`
        const [engine, extraRes] = await Promise.all([
          // Same validated history cache as the other report pages (loadEngine cacheScope).
          loadEngine(db, {
            today,
            settings,
            dataMode,
            cacheScope: membership ? engineCacheScope(user.id, membership.organisationId, membership.role, user.role) : undefined,
          }),
          db.execute(sql`
        SELECT
          (SELECT coalesce(json_agg(t), '[]'::json) FROM (
            SELECT id, period_type AS "periodType", period_start AS "periodStart", income_type AS "incomeType",
                   target_amount AS "targetAmount", currency, notes, shortfall_reason AS "shortfallReason", improvement_suggestion AS "improvementSuggestion"
            FROM targets
            WHERE is_demo = ${demoFlag}
            ORDER BY period_start DESC
          ) t) AS targets,
          (SELECT coalesce(json_object_agg(id, notes), '{}'::json)
            FROM income_entries
            WHERE is_demo = ${demoFlag} AND notes IS NOT NULL AND notes <> ''
          ) AS "incomeNotes",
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
        ])
        type ExtraRow = {
          targets: (typeof s.targets.$inferSelect)[]
          /** Income record id -> notes. The reporting engine does not carry notes; the edit dialog needs them. */
          incomeNotes: Record<string, string> | null
          users: { id: string; name: string; banned: boolean | null }[]
          budgets: (typeof s.consultantBudgets.$inferSelect)[]
          bdPaid: { currency: string; paidMinor: string | number; payments: number }[] | null
        }
        const row = (Array.isArray(extraRes) ? extraRes[0] : (extraRes as { rows: unknown[] }).rows[0]) as ExtraRow
        const bdPaid = (row.bdPaid ?? [])
          .map((r) => ({ currency: r.currency, paidMinor: Number(r.paidMinor), payments: Number(r.payments) }))
          .filter((r) => r.paidMinor !== 0 || r.payments > 0)
        return { settings, today, preset, range, engine, extra: row, bdPaid }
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
    canImport: can(user.role, "imports:manage"),
    canExport: can(user.role, "reports:export"),
    canArchive: can(user.role, "records:archive"),
  }
  const section = first(ctx.sp.section) === "hr" ? "hr" : "recruitment"
  const types: readonly IncomeType[] = SECTIONS[section].types
  const sum = incomeSummary(m, ctx.range, types)
  const tabHref = (value: string) => {
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(ctx.sp)) if (typeof v === "string" && k !== "section") p.set(k, v)
    p.set("section", value)
    return `/dashboard/income?${p}`
  }
  // A target for "all income" belongs to both sections; typed targets only to their own.
  const inSection = (t: string) => t === "all" || (types as readonly string[]).includes(t)
  const allTargetRows = extra.targets
  const allUsers = extra.users
  const budgetRows = extra.budgets
  const targetRows = allTargetRows.filter((t) => inSection(t.incomeType))
  // A banned user stays selectable only where income is already assigned to them, so editing that record never drops the link.
  const assignedIds = new Set(m.income.map((i) => i.consultantId).filter(Boolean) as string[])
  const consultantUsers = allUsers
    .filter((u) => !u.banned || assignedIds.has(u.id))
    .map((u) => ({ id: u.id, name: u.banned ? `${u.name} (inactive)` : u.name }))
  const userName = new Map(allUsers.map((u) => [u.id, u.name]))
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
  const leadExt = new Map(m.leads.map((l) => [l.id, l.externalId ?? l.name]))
  const consultantOf = new Map(m.income.map((i) => [i.id, i.consultantId ?? null]))
  const progressRows = targetProgress(m, ctx.range)
    .filter((p) => inSection(p.incomeType))
    .map((p, i) => ({
      ...p,
      id:
        targetRows.find(
          (t) =>
            t.periodStart === p.periodStart && t.periodType === p.periodType && t.incomeType === p.incomeType && t.currency === p.currency,
        )?.id ?? String(i),
    }))
  const openIncome = m.income
    .filter((i) => i.status !== "cancelled" && types.includes(i.type))
    .map((i) => ({
      id: i.id,
      externalId: i.externalId ?? i.id.slice(0, 8),
      typeLabel: INCOME_TYPE_LABEL[i.type],
      currency: i.currency,
      amount: i.amount,
      paid: Math.round(m.paymentsOf(i.id).reduce((a, p) => a + p.amount, 0) * 100) / 100,
      related: i.relatedLeadId ? (leadExt.get(i.relatedLeadId) ?? null) : null,
    }))
    .filter((i) => i.amount - i.paid > 0.004)
  const rows: IncomeRow[] = m.income
    .filter((i) => types.includes(i.type))
    .filter(
      (i) =>
        inRange(i.incomeDate, ctx.range) || m.paymentsOf(i.id).some((p) => inRange(p.date, ctx.range)) || inRange(i.invoiceDate, ctx.range),
    )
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
        lastPayment:
          pays
            .map((p) => p.date)
            .sort()
            .at(-1) ?? null,
        related: i.relatedLeadId ? (leadExt.get(i.relatedLeadId) ?? null) : null,
        consultantId: consultantOf.get(i.id) ?? null,
        consultant: consultantOf.get(i.id) ? (userName.get(consultantOf.get(i.id)!) ?? null) : null,
        notes: extra.incomeNotes?.[i.id] ?? null,
      }
    })
  // BD paid payments are a separate ledger from recruitment income, so they never entered the KPI above
  // and staff read "Collected" as all money in. Show them here, per currency, with the combined total.
  // (Loaded in the main aggregate statement above; bdPaid is empty without bd:view.)
  const bdPaidCard = bdPaid.length ? (
    <Card>
      <CardHeader>
        <CardTitle>Business Development payments received</CardTitle>
        <CardDescription>
          Paid BD invoice payments by payment date in this period. These are not in the collected-income KPI above
          (recruitment/HR ledger only) — the combined collected total per currency is shown on the right.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Currency</TableHead>
              <TableHead className="text-right">BD paid</TableHead>
              <TableHead className="text-right">Payments</TableHead>
              <TableHead className="text-right">Combined collected (income + BD)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bdPaid.map((b) => {
              const incomeCollected = sum.byCurrency.find((c) => c.currency === b.currency)?.collected ?? 0
              return (
                <TableRow key={b.currency}>
                  <TableCell className="font-medium">{b.currency}</TableCell>
                  <TableCell className="text-right font-semibold">{formatMoney(b.paidMinor / 100, b.currency)}</TableCell>
                  <TableCell className="text-right">{b.payments.toLocaleString("en-IN")}</TableCell>
                  <TableCell className="text-right font-semibold">
                    {formatMoney(incomeCollected + b.paidMinor / 100, b.currency)}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  ) : null
  const hasData = m.income.length > 0 || targetRows.length > 0

  const periodName = formatRangeShort(ctx.range)
  const periodLabel = PRESETS.find((p) => p.value === ctx.preset)?.label ?? "Custom dates"

  const shownTargetData = targetRows.map((t) => ({
    id: t.id,
    periodType: t.periodType,
    periodStart: t.periodStart,
    incomeType: t.incomeType,
    currency: t.currency,
    amount: Number(t.targetAmount),
    notes: t.notes,
  }))

  return (
    <PageContainer>
      <PageHero
        eyebrow={periodName}
        title={TITLE()}
        chips={
          <>
            <DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />
            <HeroChip label="Period" value={periodLabel} />
            {sum.currencies.length > 0 && (
              <HeroChip label={sum.currencies.length > 1 ? "Currencies" : "Currency"} value={sum.currencies.join(" · ")} />
            )}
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
      <TargetLiveProvider data={shownTargetData}>
      {!hasData ? (
        <>
          {bdPaidCard}
          {!ctx.canImport && <NoDataEmpty canImport={ctx.canImport} what="income records" />}
          {ctx.canImport && (
            <IncomeTable
              data={[]}
              canManage
              canDelete={can(ctx.user.role, "records:archive")}
              currencies={ctx.settings.currencies}
              consultants={consultantUsers}
              allowedTypes={types}
            />
          )}
          {/* Targets can be set before any income exists (for example next year's plan). */}
          {can(ctx.user.role, "targets:manage") && (
            <TargetsCard allowedTypes={types} canManage currencies={ctx.settings.currencies} today={ctx.today} data={[]} />
          )}
        </>
      ) : (
        <>
          <LinkTabs
            value={section}
            label="Income sections"
            items={(Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]).map((k) => ({
              value: k,
              label: SECTIONS[k].label,
              href: tabHref(k),
            }))}
          />
          <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
            {section === "hr"
              ? "Company income for HR services: income records with their payment details, the consultant budgets, feedback and suggestions. "
              : "Candidate and employer recruitment income: income and invoice dates, payments, targets, and the reasons and suggestions behind any shortfall. "}
            Collected income is counted on the actual payment date. Expected, proposed and invoiced amounts are shown separately and never
            counted as collected. Each currency is reported on its own.
          </p>
          {sum.byCurrency.length > 1 && (
            <Alert variant="info">
              <InfoIcon />
              <AlertDescription>
                Amounts in {sum.currencies.join(", ")} are never added together. A combined total is only shown where Settings holds a
                verified exchange rate.
              </AlertDescription>
            </Alert>
          )}
          {sum.byCurrency.length === 0 && (
            <EmptyState
              title={`No ${SECTIONS[section].label} yet`}
              description="Add an income record below, or import income from Excel."
            />
          )}
          {sum.byCurrency.map((c) => (
            <section key={c.currency} aria-label={`Income in ${c.currency}`} className="grid gap-4 *:min-w-0 xl:grid-cols-3">
              <WhileTargetsPending
                fallback={
                  <KpiCard
                    label={`Collected income — ${section === "hr" ? "HR services" : "recruitment"} only (${c.currency})`}
                    icon={WalletIcon}
                    value={formatMoney(c.collected, c.currency)}
                    comparison="Updating target progress…"
                  />
                }
              >
                <KpiCard
                  label={`Collected income — ${section === "hr" ? "HR services" : "recruitment"} only (${c.currency})`}
                  icon={WalletIcon}
                  meta="By payment date · excludes BD payments (below)"
                  value={formatMoney(c.collected, c.currency)}
                  comparison={
                    c.target ? (
                      <>
                        <b>{formatPct(c.achievement)}</b> of target (basis: collected by payment date)
                        {c.shortfall ? (
                          <>
                            {" "}
                            · shortfall <b>{formatMoney(c.shortfall, c.currency)}</b>
                          </>
                        ) : null}
                      </>
                    ) : (
                      "No target set for this period"
                    )
                  }
                  target={
                    c.target ? { actual: c.collected, target: c.target, format: (n) => formatMoney(n, c.currency, { compact: true }) } : null
                  }
                  footer={[
                    { label: "Outstanding", value: formatMoney(c.outstanding, c.currency) },
                    { label: "Proposed", value: formatMoney(c.proposed, c.currency) },
                    { label: "Expected", value: formatMoney(c.expected, c.currency) },
                  ]}
                  footerInset
                />
              </WhileTargetsPending>
              <Card className="xl:col-span-2">
                <CardHeader>
                  <CardTitle>Income by type ({c.currency})</CardTitle>
                  <CardDescription>
                    Basis: Achieved = collected (by payment date) ÷ target for the period. Invoiced is shown separately and does not count
                    toward achievement.
                  </CardDescription>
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
                          <TableCell className="text-right">
                            <WhileTargetsPending fallback="…">
                              {t.target ? formatMoney(t.target, c.currency) : <span className="text-muted-foreground">Not set</span>}
                            </WhileTargetsPending>
                          </TableCell>
                          <TableCell className="text-right">
                            <WhileTargetsPending fallback="…">{formatPct(t.achievement)}</WhileTargetsPending>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </section>
          ))}
          {bdPaidCard}
          <IncomeCharts monthly={sum.monthly} weekly={sum.weekly} currencies={sum.currencies} base={ctx.settings.baseCurrency} />
          <Card>
            <CardHeader>
              <CardTitle className="text-section-title">
                {section === "hr" ? "Company income and payment details" : "Candidate and employer income"}
              </CardTitle>
              <CardDescription>Records dated, invoiced or paid in the period. Multiple payments per record are supported.</CardDescription>
              {ctx.canImport && (
                <CardAction>
                  <PaymentsCard entries={openIncome} today={ctx.today} />
                </CardAction>
              )}
            </CardHeader>
            <CardContent>
              <IncomeTable
                key={section}
                data={rows}
                canManage={ctx.canImport}
                canDelete={can(ctx.user.role, "records:archive")}
                currencies={ctx.settings.currencies}
                consultants={consultantUsers}
                allowedTypes={types}
              />
            </CardContent>
          </Card>
          <TargetReasonsCard canManage={can(ctx.user.role, "targets:manage")} rows={progressRows} />
          {section === "hr" && (
            <ConsultantsCard
              canManage={can(ctx.user.role, "targets:manage")}
              summary={consultants}
              budgets={shownBudgets}
              consultants={consultantUsers}
              currencies={ctx.settings.currencies}
              defaultMonth={ctx.range.to.slice(0, 7)}
            />
          )}
          <TargetsCard
            key={section}
            allowedTypes={types}
            canManage={can(ctx.user.role, "targets:manage")}
            currencies={ctx.settings.currencies}
            today={ctx.today}
            data={shownTargetData}
          />
        </>
      )}
      </TargetLiveProvider>
    </PageContainer>
  )
}
