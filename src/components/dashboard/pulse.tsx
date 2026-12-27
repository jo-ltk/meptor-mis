import { Suspense } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import {
  ArrowRightIcon,
  CircleCheckIcon,
  HandCoinsIcon,
  ListChecksIcon,
  MegaphoneIcon,
  TargetIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  TrophyIcon,
  UserRoundPlusIcon,
  WalletIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react"
import { CrownGround } from "@/components/page-hero"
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
    <section aria-label="This period at a glance" data-rise className="grid min-w-0 gap-4 lg:gap-5">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5 xl:grid-cols-4">
        <h2 className="sr-only">Figures</h2>
        <KpiCard
          roll
          icon={WalletIcon}
          hue={195}
          label="Money received"
          // From one crore the short form: the card below has the full amount.
          value={formatMoney(goal.got, goal.currency, { compact: goal.got >= 1e7 })}
          href={`/dashboard/income?${dates}`}
          delta={change}
          comparison={was(formatMoney(before, goal.currency, { compact: before >= 1e5 }))}
        />
        <KpiCard
          roll
          icon={UserRoundPlusIcon}
          hue={250}
          label="New enquiries"
          value={formatInt(enquiries.value)}
          delta={pctChange(enquiries.value, enquiries.previous)}
          comparison={was(formatInt(enquiries.previous))}
        />
        <KpiCard
          roll
          icon={TrophyIcon}
          hue={75}
          label="Joined, placed or won"
          value={formatInt(converted.value)}
          delta={pctChange(converted.value, converted.previous)}
          comparison={was(formatInt(converted.previous))}
        />
        <KpiCard
          icon={MegaphoneIcon}
          hue={300}
          label="Best ad source"
          value={top?.label ?? null}
          href={top ? `/dashboard/${top.platform}-ads?${dates}` : undefined}
          emptyText="No Google or Meta enquiries"
          comparison={top && <>{formatPct((top.enquiries.value / enquiries.value) * 100)} of enquiries</>}
        />
      </div>
      <Suspense fallback={<NextUpWaiting />}>
        <NextUp actions={actions} />
      </Suspense>
      <div className="grid min-w-0 gap-4 lg:grid-cols-5 lg:gap-5">
        <GoalCard period={period} goal={goal} money={money} change={change} trend={trend} noun={noun} bd={bd} href={goalHref} dates={dates} />
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 lg:gap-5">
          <Suspense fallback={<Skeleton className="h-60 flex-1 rounded-xl" />}>
            <AfterThat actions={actions} />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-36 rounded-xl" />}>
            <NotPaid unpaid={unpaid} />
          </Suspense>
        </div>
      </div>
    </section>
  )
}

/** The title row of a card on the first screen. */
function CardHead({ icon: Icon, hue, children, side }: { icon: LucideIcon; hue: number; children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3" style={{ "--h": hue } as React.CSSProperties}>
      <span aria-hidden className="tint-tile grid size-10 shrink-0 place-items-center rounded-full">
        <Icon className="size-4.5" />
      </span>
      <h2 className="flex min-w-0 flex-1 items-center gap-2 text-card-title">{children}</h2>
      {side}
    </div>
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
        <CardHead icon={TargetIcon} hue={195} side={<Badge variant={LOOK[goal.state]}>{GOAL_WORDS[goal.state]}</Badge>}>
            Money goal
            <MetricInfo label="the money goal">
              Payments received on recruitment and HR services income, against the income target for the same dates. Currencies are never
              added together.
            </MetricInfo>
        </CardHead>
        <p className="mt-4 text-body-sm text-muted-foreground tabular-nums">
          <span className="me-1.5 text-kpi text-foreground">{amount(goal.got)}</span>
          {goal.goal > 0 ? `of ${amount(goal.goal)}` : "received"} · {period}
        </p>
        {goal.goal > 0 && (
          <div className="mt-3">
            <TargetBar barOnly actual={goal.got} target={goal.goal} pace={goal.daysLeft ? goal.pace : undefined} format={amount} />
          </div>
        )}
        <p className="mt-3 text-body-sm">
          {goal.state === "none" ? (
            href ? (
              <span className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-input bg-muted p-3">
                <span className="min-w-0 text-muted-foreground">A goal shows how far you are, every day.</span>
                <Link href={href} className={buttonVariants({ variant: "outline" })}>
                  <TargetIcon />
                  Set a money goal
                </Link>
              </span>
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
    <Card className="gap-3 px-(--card-spacing)">
      <CardHead icon={HandCoinsIcon} hue={75}>
        Money to collect
      </CardHead>
      <div className="text-body-sm text-muted-foreground">
        <UnpaidLine unpaid={unpaid} />
      </div>
    </Card>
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
        <div key={x.currency} className="border-t border-border pt-3">
          <p className="text-section-title break-words text-foreground tabular-nums">{formatMoney(x.all, x.currency)}</p>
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

/** The same green card at the same height, so nothing is blank or jumps while the list is read. */
export function NextUpWaiting() {
  return (
    <Card aria-hidden className="hero-scope relative isolate h-[10.125rem] justify-center border-transparent bg-[color-mix(in_oklab,var(--hero)_84%,var(--aqua))] px-(--card-spacing) sm:h-[7.125rem]">
      <CrownGround />
      <span className="text-caption font-medium text-muted-foreground">Do this next</span>
      <Skeleton className="h-6 w-56 max-w-full" />
    </Card>
  )
}

/** The most urgent thing today, above everything that is only to look at. */
export async function NextUp({ actions }: { actions: Actions }) {
  const { list, missing } = await actions
  const [first] = list
  return (
    <Card
      data-tour="next"
      className={cn(
        "min-h-[10.125rem] gap-4 px-(--card-spacing) sm:min-h-[7.125rem] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between",
        first && "hero-scope relative isolate border-transparent bg-[color-mix(in_oklab,var(--hero)_84%,var(--aqua))] text-hero-foreground",
      )}
    >
      {first ? (
        <>
          <CrownGround />
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-secondary max-sm:hidden">
              <ZapIcon className="size-6" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="flex flex-wrap items-center gap-2 text-caption font-medium text-muted-foreground">
                Do this next
                {/* Late work says so in the red every other page has for it. */}
                {first.late && <span className="rounded-full bg-destructive-soft px-2 py-0.5 text-destructive">Late</span>}
              </h2>
              <p className="text-page-title text-balance">{first.title}</p>
              <p className="text-body-sm text-muted-foreground">{first.why}</p>
            </div>
          </div>
          <Link href={first.href} className={buttonVariants({ size: "lg", className: "max-sm:w-full" })}>
            {first.button}
            <ArrowRightIcon />
          </Link>
        </>
      ) : (
        <div className="flex items-center gap-4">
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-success-soft text-success">
            <CircleCheckIcon className="size-6" />
          </span>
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
    <Card className="flex-1 gap-3 px-(--card-spacing)">
      <CardHead icon={ListChecksIcon} hue={250}>
        After that
      </CardHead>
      {rest.length === 0 && <p className="text-body-sm text-muted-foreground">Nothing else is waiting today.</p>}
      <ul aria-label="After that" className="-mx-2 divide-y divide-border empty:hidden">
        {soon.map(waitingItem)}
      </ul>
      {later.length > 0 && (
        <details className="group -mx-2">
          <summary className={cn(WAITING, "cursor-pointer list-none text-primary-ink group-open:hidden [&::-webkit-details-marker]:hidden")}>
            Show {later.length} more
          </summary>
          <ul aria-label="Later" className="divide-y divide-border">
            {later.map(waitingItem)}
          </ul>
        </details>
      )}
    </Card>
  )
}

const WAITING =
  "group/go flex min-h-11 items-center justify-between gap-3 rounded-md px-2 py-2 text-body-sm font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/45 lg:min-h-10"
const waitingItem = (a: NextAction) => (
  <li key={a.id}>
    <Link href={a.href} title={a.why} className={WAITING}>
      <span className="min-w-0">{a.title}</span>
      <ArrowRightIcon
        aria-hidden
        className="size-4 shrink-0 text-primary-ink transition-transform group-hover/go:translate-x-0.5 motion-reduce:transition-none"
      />
    </Link>
  </li>
)
