import { Suspense } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import { ArrowRightIcon, CircleCheckIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react"
import { AreaTrend, type TrendPoint } from "@/components/dashboard/area-trend"
import { KpiCard, TargetBar } from "@/components/dashboard/kpi-card"
import { MetricInfo } from "@/components/dashboard/sdk"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { GOAL_WORDS, type Goal, type GoalState, type NextAction } from "@/lib/dashboard/pulse"
import { formatInt, formatMoney, formatPct, pctChange } from "@/lib/format"
import type { BdIncome, MoneyByCurrency, PlatformSummary, Unpaid } from "@/lib/reporting/reports"
import { cn } from "@/lib/utils"
import { formatMonth } from "@/lib/dates"

const LOOK: Record<GoalState, React.ComponentProps<typeof Badge>["variant"]> = {
  done: "success",
  "on-track": "success",
  close: "warning",
  behind: "destructive",
  none: "muted",
}

type UnpaidNow = Promise<{ rows: Unpaid[]; withBd: boolean; missing: boolean }>
type Actions = Promise<{ list: NextAction[]; missing?: boolean }>
type Noun = "week" | "month" | "period"
/** Money received and the goal, month by month, in the goal's currency. */
export type MoneyTrend = { from: string; received: number; goal: number }[]

/**
 * The first screen of the Dashboard, Weekly MIS and Monthly MIS: four figures, the one thing to do next, the money goal with its months,
 * and what waits after that. Everything else on those pages is closed below it.
 */
export function Pulse({
  period,
  goal,
  money,
  before,
  trend,
  bd,
  unpaid,
  summary,
  noun,
  dates,
  goalHref,
  actions,
}: {
  /** The dates shown, in words. */
  period: string
  goal: Goal
  money: readonly MoneyByCurrency[]
  /** Received in the period before, in the goal's currency. */
  before: number
  trend: MoneyTrend
  /** Business Development payments of the period; left out when this user has none to see. */
  bd?: Promise<BdIncome>
  /** Money billed and not paid as of today, whatever period is shown. */
  unpaid: UnpaidNow
  summary: PlatformSummary
  noun: Noun
  /** The same dates for an address, so a page opened from here shows the same period. */
  dates: string
  /** Where a goal is set, for people who may. */
  goalHref?: string
  actions: Actions
}) {
  const { enquiries, converted } = summary.total
  const best = summary.platforms.filter((p) => p.platform !== "other").sort((a, b) => b.enquiries.value - a.enquiries.value)[0]
  const top = best?.enquiries.value ? best : null
  const was = (n: string) => `${n} the ${noun} before`
  const change = pctChange(goal.got, before)
  return (
    <section aria-label="This period at a glance" data-rise className="grid min-w-0 gap-4">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <h2 className="sr-only">Figures</h2>
        <KpiCard
          roll
          label="Money received"
          // From one crore the short form: the card below has the full amount.
          value={formatMoney(goal.got, goal.currency, { compact: goal.got >= 1e7 })}
          href={`/dashboard/income?${dates}`}
          delta={change}
          comparison={was(formatMoney(before, goal.currency, { compact: before >= 1e5 }))}
        />
        <KpiCard
          roll
          label="New enquiries"
          value={formatInt(enquiries.value)}
          delta={pctChange(enquiries.value, enquiries.previous)}
          comparison={was(formatInt(enquiries.previous))}
        />
        <KpiCard
          roll
          label="Joined, placed or won"
          value={formatInt(converted.value)}
          delta={pctChange(converted.value, converted.previous)}
          comparison={was(formatInt(converted.previous))}
        />
        <KpiCard
          label="Best ad source"
          value={top?.label ?? null}
          href={top ? `/dashboard/${top.platform}-ads?${dates}` : undefined}
          emptyText="No Google or Meta enquiries"
          comparison={top && <>{formatPct((top.enquiries.value / enquiries.value) * 100)} of enquiries</>}
        />
      </div>
      <Suspense fallback={<Skeleton className="h-36 rounded-xl sm:h-20" />}>
        <NextUp actions={actions} />
      </Suspense>
      <div className="grid min-w-0 gap-4 lg:grid-cols-5">
        <GoalCard period={period} goal={goal} money={money} change={change} trend={trend} noun={noun} bd={bd} href={goalHref} dates={dates} />
        <Card className="gap-8 px-(--card-spacing) lg:col-span-2">
          <Suspense fallback={<Skeleton className="h-40" />}>
            <AfterThat actions={actions} />
          </Suspense>
          <Suspense fallback={<Skeleton className="mt-auto h-14" />}>
            <NotPaid unpaid={unpaid} />
          </Suspense>
        </Card>
      </div>
    </section>
  )
}

function GoalCard({
  period,
  goal,
  money,
  change,
  trend,
  noun,
  bd,
  href,
  dates,
}: {
  period: string
  goal: Goal
  money: readonly MoneyByCurrency[]
  change: number | null
  trend: MoneyTrend
  noun: Noun
  bd?: Promise<BdIncome>
  href?: string
  dates: string
}) {
  const amount = (n: number) => formatMoney(n, goal.currency)
  const others = money.filter((m) => m.currency !== goal.currency && m.collected)
  const withGoal = trend.some((x) => x.goal > 0)
  const points = trend.map((x): TrendPoint => {
    const name = formatMonth(x.from)
    return {
      label: name.split(" ")[0],
      name,
      values: withGoal ? [x.received, x.goal] : [x.received],
      texts: withGoal ? [amount(x.received), amount(x.goal)] : [amount(x.received)],
    }
  })
  const flat = change !== null && Math.abs(change) < 0.05
  const Trend = (change ?? 0) < 0 ? TrendingDownIcon : TrendingUpIcon
  return (
    <Card className="gap-5 px-(--card-spacing) lg:col-span-3">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-card-title">
            Money goal
            <MetricInfo label="the money goal">
              Payments received on recruitment and HR services income, against the income target for the same dates. Currencies are never
              added together.
            </MetricInfo>
          </h2>
          <Badge variant={LOOK[goal.state]}>{GOAL_WORDS[goal.state]}</Badge>
        </div>
        <p className="text-body-sm text-muted-foreground tabular-nums">
          {goal.goal > 0 ? `${amount(goal.got)} of ${amount(goal.goal)}` : `${amount(goal.got)} received`} · {period}
        </p>
        {goal.goal > 0 && (
          <div className="mt-4">
            <TargetBar barOnly actual={goal.got} target={goal.goal} pace={goal.daysLeft ? goal.pace : undefined} format={amount} />
          </div>
        )}
        <p className="mt-3 text-body-sm">
          {goal.state === "none" ? (
            href ? (
              <Link href={href} className="font-medium text-primary-ink underline-offset-4 hover:underline">
                Set a money goal
              </Link>
            ) : (
              "No money goal is set for these dates."
            )
          ) : goal.state === "done" ? (
            <>
              <b className="tabular-nums">{amount(goal.got - goal.goal)}</b> more than the goal. Well done!
            </>
          ) : (
            <>
              <b className="tabular-nums">{amount(goal.left)}</b>{" "}
              {goal.daysLeft
                ? `to go, ${goal.daysLeft === 1 ? "today is the last day" : `${formatInt(goal.daysLeft)} days left`}`
                : "short of the goal"}
            </>
          )}
        </p>
      </div>
      {points.length > 1 && <AreaTrend points={points} series={withGoal ? ["Received", "Goal"] : ["Received"]} label="Money received by month" />}
      <div className="mt-auto grid gap-1 text-body-sm text-muted-foreground">
        {change !== null && (
          <p className="flex items-center gap-1.5 font-medium text-foreground">
            {flat ? `Same as the ${noun} before` : `Trending ${change > 0 ? "up" : "down"} by ${formatPct(Math.abs(change))} this ${noun}`}
            {!flat && <Trend aria-hidden className="size-4" />}
          </p>
        )}
        <p>
          Recruitment and HR services.
          {others.length > 0 && ` Also ${others.map((m) => formatMoney(m.collected, m.currency)).join(" and ")}.`}
          {bd && (
            <Suspense fallback={<span aria-hidden className="block h-5" />}>
              <PlusBd bd={bd} goal={goal} />
            </Suspense>
          )}{" "}
          <Link href={`/dashboard/income?${dates}`} className="whitespace-nowrap text-primary-ink underline-offset-4 hover:underline focus-visible:underline">
            Open income
          </Link>
        </p>
      </div>
    </Card>
  )
}

/** Money due has its own place beside the goal; it disappears only when there is none. */
async function NotPaid({ unpaid }: { unpaid: UnpaidNow }) {
  const { rows, missing } = await unpaid
  if (!missing && !rows.some((x) => x.all > 0)) return null
  return (
    <div>
      <h2 className="text-card-title">Money to collect</h2>
      <div className="text-body-sm text-muted-foreground">
        <UnpaidLine unpaid={unpaid} />
      </div>
    </div>
  )
}

/** One line per currency: what is still unpaid today, and how much of it belongs to which workflow. */
export async function UnpaidLine({ unpaid }: { unpaid: UnpaidNow }) {
  const { rows, withBd, missing } = await unpaid
  const open = rows.filter((x) => x.all > 0)
  if (!open.length && !missing) return null
  return (
    <div className="grid gap-3">
      <p>Not paid yet, right now</p>
      {open.map((x) => (
        <div key={x.currency}>
          <p className="font-medium text-foreground tabular-nums">{formatMoney(x.all, x.currency)}</p>
          <p className="text-caption tabular-nums">
            {withBd && x.bd > 0
              ? `Recruitment and HR services ${formatMoney(x.own, x.currency)} · Business Development ${formatMoney(x.bd, x.currency)}`
              : "Recruitment and HR services"}
          </p>
        </div>
      ))}
      {missing && <p>Unpaid Business Development invoices could not be loaded.</p>}
    </div>
  )
}

/** The goal is for recruitment and HR services only, so Business Development money is named beside it and never moves the bar. */
async function PlusBd({ bd, goal }: { bd: Promise<BdIncome>; goal: Goal }) {
  const paid = await bd
  if (!paid) return " Business Development payments could not be loaded."
  const parts = paid.filter((x) => x.minor !== 0).map((x) => formatMoney(x.minor / 100, x.currency))
  if (!parts.length) return null
  const same = paid.find((x) => x.currency === goal.currency)?.minor
  return (
    <>
      {" "}
      Business Development brought {parts.join(" and ")} more
      {same ? `, ${formatMoney(Math.round(goal.got * 100 + same) / 100, goal.currency)} in all` : ""}.
    </>
  )
}

/** The most urgent thing today, above everything that is only to look at. */
async function NextUp({ actions }: { actions: Actions }) {
  const { list, missing } = await actions
  const [first] = list
  return (
    <Card className="gap-3 px-(--card-spacing) sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      {first ? (
        <>
          <div className="min-w-0 flex-1">
            <h2 className="text-caption text-muted-foreground">Do this next</h2>
            <p className={cn("text-section-title text-balance", first.late && "text-destructive")}>{first.title}</p>
            <p className="text-body-sm text-muted-foreground">{first.why}</p>
          </div>
          <Link href={first.href} className={buttonVariants({ size: "lg", className: "max-sm:w-full" })}>
            {first.button}
            <ArrowRightIcon />
          </Link>
        </>
      ) : (
        <div className="flex items-start gap-3">
          <CircleCheckIcon aria-hidden className="mt-1 size-4.5 shrink-0 text-success" />
          <div>
            <h2 className="text-section-title">Nothing due today</h2>
            <p className="text-body-sm text-muted-foreground">
              No calls to make and no payments to ask for. A person shows up here on the day you planned to call them.
            </p>
          </div>
        </div>
      )}
      {missing && (
        <p className="w-full text-caption text-muted-foreground">Business Development work could not be loaded. Reload the page to see it.</p>
      )}
    </Card>
  )
}

async function AfterThat({ actions }: { actions: Actions }) {
  const rest = (await actions).list.slice(1)
  const soon = rest.slice(0, 4)
  const later = rest.slice(4)
  return (
    <div>
      <h2 className="text-card-title">After that</h2>
      {rest.length === 0 && <p className="text-body-sm text-muted-foreground">Nothing else is waiting today.</p>}
      <ul aria-label="After that" className="-mx-2 mt-2">
        {soon.map(waitingItem)}
      </ul>
      {later.length > 0 && (
        <details className="group -mx-2">
          <summary className={cn(WAITING, "cursor-pointer list-none text-primary-ink group-open:hidden [&::-webkit-details-marker]:hidden")}>
            Show {later.length} more
          </summary>
          <ul aria-label="Later">{later.map(waitingItem)}</ul>
        </details>
      )}
    </div>
  )
}

const WAITING =
  "flex min-h-11 items-center justify-between gap-3 rounded-md px-2 text-body-sm transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/45 lg:min-h-10"
const waitingItem = (a: NextAction) => (
  <li key={a.id}>
    <Link href={a.href} title={a.why} className={WAITING}>
      <span className="min-w-0">{a.title}</span>
      <ArrowRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  </li>
)
