import { dataAge } from "@/components/data-freshness"
import { Pulse } from "@/components/dashboard/pulse"
import { LEAD_PATH } from "@/lib/assistant/links"
import { bdOpenWork, bdOutstanding, bdWaiting } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { goalOf, nextActions } from "@/lib/dashboard/pulse"
import { formatDate, formatRangeShort, type Range } from "@/lib/dates"
import { LEAD_TYPES } from "@/lib/domain"
import { formatMoney } from "@/lib/format"
import { isModuleEnabledFor, isPartEnabledFor } from "@/lib/modules/access"
import type { reportContext } from "@/lib/page-context"
import { PRESETS } from "@/lib/period"
import { can } from "@/lib/permissions"
import { moneyByCurrency, unpaidByCurrency, type BdIncome, type PlatformSummary } from "@/lib/reporting/reports"

type Ctx = Awaited<ReturnType<typeof reportContext>>

/** What is waiting today: the same list on the Dashboard, Weekly MIS and Monthly MIS, whatever period they show. */
async function waiting(ctx: Ctx, unmapped: number | null) {
  const { engine: m, today, user } = ctx
  const [bdModule, callsPart] = await Promise.all([
    isModuleEnabledFor(user, "business-development"),
    isPartEnabledFor(user, "bd-follow-ups"),
  ])
  const callsPage = bdModule && callsPart && can(user.role, "bd:view")
  let missing = false
  const bd =
    bdModule && clientProfile() !== "recruitment" && can(user.role, "bd:view")
      ? await bdWaiting()
          .then(async (due) => ({ ...due, open: await bdOpenWork() }))
          .catch((e: unknown) => {
          console.error("[dashboard] work waiting:", e instanceof Error ? e.message : e)
          missing = true
          return null
        })
      : null
  const late = m.followUpsOverdueNow()
  const due = m.followUpsDue({ from: today, to: today })
  /** Without the Follow-ups page: the lead list that holds most of these calls. */
  const listOf = (calls: typeof late) => {
    const n = (type: (typeof LEAD_TYPES)[number]) => calls.filter((l) => l.type === type).length
    return `${LEAD_PATH[[...LEAD_TYPES].sort((a, b) => n(b) - n(a))[0]]}?scope=all&view=due`
  }
  const unpaid = m
    .currencies()
    .map((currency) => [m.outstanding(today, null, currency), currency] as const)
    .filter(([n]) => n > 0)
    .map(([n, currency]) => formatMoney(n, currency))
  const { latest, stale } = dataAge(ctx.imports, today, m.latestActivityDate())
  const list = nextActions({
    overdue: late.length + (callsPage ? (bd?.tasksOverdue ?? 0) : 0),
    dueToday: due.length + (callsPage ? (bd?.tasksDue ?? 0) : 0),
    callsHref: (show) => (callsPage ? `/dashboard/follow-ups?show=${show}` : listOf(show === "overdue" ? late : due)),
    lateInvoices: bd?.invoicesOverdue ?? 0,
    openEnquiries: bd?.open.enquiries ?? 0,
    unpaidInvoices: bd?.open.invoices ?? 0,
    unpaid: unpaid.length ? unpaid.join(" and ") : null,
    oldData: stale && ctx.canImport ? formatDate(latest) : null,
    unmapped: can(user.role, "settings:manage") ? unmapped : null,
  })
  return { list, missing }
}

/** The first screen of a report page for the period it shows. */
export function PeriodPulse({
  ctx,
  range,
  toDate,
  summary,
  noun,
  bd,
  unmapped = null,
}: {
  ctx: Ctx
  range: Range
  toDate?: boolean
  summary: PlatformSummary
  noun: React.ComponentProps<typeof Pulse>["noun"]
  bd?: Promise<BdIncome>
  /** Share of enquiries from unmapped sources, when it is high enough to act on. */
  unmapped?: number | null
}) {
  const money = moneyByCurrency(ctx.engine, range)
  // `bd` is only passed when this user may see Business Development money.
  const unpaid = async () => {
    const owed = bd
      ? await bdOutstanding([null]).then(
          ([now]) => now,
          (e: unknown) => {
            console.error("[dashboard] unpaid money:", e instanceof Error ? e.message : e)
            return null
          },
        )
      : undefined
    return { rows: unpaidByCurrency(ctx.engine, ctx.today, owed), withBd: !!owed, missing: owed === null }
  }
  return (
    <Pulse
      period={
        (noun === "period" && ctx.preset !== "custom" && PRESETS.find((p) => p.value === ctx.preset)?.label) || formatRangeShort(range)
      }
      unpaid={unpaid()}
      goal={goalOf(money, ctx.engine.settings.baseCurrency, range, ctx.today, toDate)}
      money={money}
      bd={bd}
      summary={summary}
      noun={noun}
      goalHref={can(ctx.user.role, "targets:manage") ? "/dashboard/income" : undefined}
      actions={waiting(ctx, unmapped)}
    />
  )
}
