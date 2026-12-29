import { serverEnv } from "@/config/server"
import { dataAge } from "@/components/data-freshness"
import { Pulse } from "@/components/dashboard/pulse"
import { LEAD_PATH } from "@/lib/assistant/links"
import { bdOverview, bdPaymentsReceived, type BdOverview } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { goalOf, nextActions } from "@/lib/dashboard/pulse"
import { formatDate, formatRangeShort, type Range } from "@/lib/dates"
import { safeErrorFacts } from "@/lib/db-errors"
import { LEAD_TYPES } from "@/lib/domain"
import { formatMoney } from "@/lib/format"
import { isModuleEnabledFor, isPartEnabledFor } from "@/lib/modules/access"
import type { reportContext } from "@/lib/page-context"
import { periodQuery, PRESETS } from "@/lib/period"
import { can } from "@/lib/permissions"
import {
  incomeTrendMonths,
  moneyWithBd,
  previousRange,
  receivedIn,
  unpaidByCurrency,
  type PlatformSummary,
} from "@/lib/reporting/reports"

type Ctx = Awaited<ReturnType<typeof reportContext>>
/** undefined: Business Development is off or not this user's. null: it could not be read. */
type Overview = Promise<BdOverview | null | undefined>

async function ownOverview({ user }: Ctx) {
  const on = clientProfile(serverEnv) !== "recruitment" && can(user.role, "bd:view") && (await isModuleEnabledFor(user, "business-development"))
  return on ? bdOverview([], [null]) : undefined
}

/** What is waiting today: the same list on the Dashboard, Weekly MIS and Monthly MIS, whatever period they show. */
async function waiting(ctx: Ctx, unmapped: number | null, overview: Overview) {
  const { engine: m, today, user } = ctx
  const [callsPart, all] = await Promise.all([
    isPartEnabledFor(user, "bd-follow-ups"),
    overview,
  ])
  const callsPage = callsPart && clientProfile(serverEnv) !== "recruitment"
  const bd = all && { ...all.waiting, open: all.open }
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
  return { list, missing: all === null }
}

/** The first screen of a report page for the period it shows. */
export async function PeriodPulse({
  ctx,
  range,
  toDate,
  summary,
  noun,
  withBd = false,
  overview = ownOverview(ctx),
  unmapped = null,
}: {
  ctx: Ctx
  range: Range
  toDate?: boolean
  summary: PlatformSummary
  noun: React.ComponentProps<typeof Pulse>["noun"]
  /** Only when this user may see Business Development money: its payments are then part of Money received and the goal. */
  withBd?: boolean
  /** When the page reads more of it for itself. Its first date must be null: what is unpaid now. */
  overview?: Overview
  /** Share of enquiries from unmapped sources, when it is high enough to act on. */
  unmapped?: number | null
}) {
  const previous = previousRange(range)
  const months = incomeTrendMonths(range)
  // One statement for the period, the one before it and every month of the chart. null: could not be read, and the card says so.
  const paid = withBd
    ? await bdPaymentsReceived([range, previous, ...months]).catch((e: unknown) => {
        console.error("[pulse] business development:", safeErrorFacts(e))
        return null
      })
    : undefined
  const bd = paid === undefined ? undefined : (paid?.[0] ?? null)
  const money = moneyWithBd(ctx.engine, range, bd)
  const unpaid = async () => {
    const owed = withBd ? ((await overview)?.owed[0] ?? null) : undefined
    return { rows: unpaidByCurrency(ctx.engine, ctx.today, owed), withBd: !!owed, missing: owed === null }
  }
  const goal = goalOf(money, ctx.engine.settings.baseCurrency, range, ctx.today, toDate)
  return (
    <Pulse
      period={
        (noun === "period" && ctx.preset !== "custom" && PRESETS.find((p) => p.value === ctx.preset)?.label) || formatRangeShort(range)
      }
      unpaid={unpaid()}
      goal={goal}
      before={receivedIn(ctx.engine, previous, goal.currency, paid?.[1])}
      trend={months.map((m, i) => ({
        from: m.from,
        received: receivedIn(ctx.engine, m, goal.currency, paid?.[i + 2]),
        goal: ctx.engine.target(m, null, goal.currency),
      }))}
      money={money}
      bd={bd}
      summary={summary}
      noun={noun}
      dates={periodQuery(noun === "period" ? ctx.preset : "custom", range)}
      goalHref={can(ctx.user.role, "targets:manage") ? "/dashboard/income" : undefined}
      actions={waiting(ctx, unmapped, overview)}
    />
  )
}
