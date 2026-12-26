import { Suspense } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import {
  ArrowRightIcon,
  CircleCheckIcon,
  ClockIcon,
  PartyPopperIcon,
  TargetIcon,
  TrendingUpIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react"
import { KpiCard, TargetBar } from "@/components/dashboard/kpi-card"
import { MetricInfo } from "@/components/dashboard/sdk"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { GOAL_WORDS, type Goal, type GoalState, type NextAction } from "@/lib/dashboard/pulse"
import { formatInt, formatMoney, formatPct, pctChange } from "@/lib/format"
import type { BdIncome, MoneyByCurrency, PlatformSummary, Unpaid } from "@/lib/reporting/reports"
import { cn } from "@/lib/utils"

const CARD = "flex min-w-0 flex-col rounded-2xl border border-border bg-card p-6 shadow-card"
/** Below a laptop a card dissolves into its parts: the first keeps the frame, the small print moves under the figures. */
const SPLIT = "max-lg:contents"
const FIRST = "min-w-0 max-lg:rounded-2xl max-lg:border max-lg:border-border max-lg:bg-card max-lg:p-4 max-lg:shadow-card sm:max-lg:p-6"

const LOOK: Record<GoalState, { icon: LucideIcon; tone: string }> = {
  done: { icon: PartyPopperIcon, tone: "bg-success-soft text-success" },
  "on-track": { icon: TrendingUpIcon, tone: "bg-success-soft text-success" },
  close: { icon: ClockIcon, tone: "bg-warning-soft text-warning" },
  behind: { icon: TriangleAlertIcon, tone: "bg-destructive-soft text-destructive" },
  none: { icon: TargetIcon, tone: "bg-muted text-muted-foreground" },
}

type UnpaidNow = Promise<{ rows: Unpaid[]; withBd: boolean; missing: boolean }>
type Noun = "week" | "month" | "period"

/**
 * The first screen of the Dashboard, Weekly MIS and Monthly MIS: the one thing to do next, the money goal against what came in, and three
 * figures. Everything else on those pages is closed below it.
 */
export function Pulse({
  period,
  goal,
  money,
  bd,
  unpaid,
  summary,
  noun,
  dates,
  goalHref,
  actions,
}: {
  /** The dates shown, in words. Phones say it on the money card, where the page title is not shown. */
  period: string
  goal: Goal
  money: readonly MoneyByCurrency[]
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
  actions: Promise<{ list: NextAction[]; missing?: boolean }>
}) {
  const { enquiries, converted } = summary.total
  const best = summary.platforms.filter((p) => p.platform !== "other").sort((a, b) => b.enquiries.value - a.enquiries.value)[0]
  const top = best?.enquiries.value ? best : null
  const before = (n: number) => `${formatInt(n)} in the ${noun} before`
  return (
    <section aria-label="This period at a glance" className="grid gap-3 lg:grid-cols-5 lg:gap-4">
      <Suspense
        fallback={
          // Phones show it as two cards. Both keep their place, so nothing below them jumps.
          <>
            <Skeleton className="h-47 rounded-2xl lg:col-span-2 lg:h-auto" />
            <Skeleton className="order-1 h-55 rounded-2xl lg:hidden" />
          </>
        }
      >
        <NextUp actions={actions} />
      </Suspense>
      <GoalCard period={period} goal={goal} money={money} bd={bd} unpaid={unpaid} href={goalHref} dates={dates} />
      <div className="grid grid-cols-3 gap-2 sm:gap-4 lg:col-span-5">
        <KpiCard
          label="New enquiries"
          value={formatInt(enquiries.value)}
          delta={pctChange(enquiries.value, enquiries.previous)}
          comparison={before(enquiries.previous)}
        />
        <KpiCard
          label="Joined, placed or won"
          value={formatInt(converted.value)}
          delta={pctChange(converted.value, converted.previous)}
          comparison={before(converted.previous)}
        />
        <KpiCard
          label="Best ad source"
          value={top?.label ?? null}
          href={top ? `/dashboard/${top.platform}-ads?${dates}` : undefined}
          emptyText="No Google or Meta enquiries"
          comparison={top && <>{formatPct((top.enquiries.value / enquiries.value) * 100)} of enquiries</>}
        />
      </div>
    </section>
  )
}

function GoalCard({
  period,
  goal,
  money,
  bd,
  unpaid,
  href,
  dates,
}: {
  period: string
  goal: Goal
  money: readonly MoneyByCurrency[]
  bd?: Promise<BdIncome>
  unpaid: UnpaidNow
  href?: string
  dates: string
}) {
  const { icon: Icon, tone } = LOOK[goal.state]
  const amount = (n: number) => formatMoney(n, goal.currency)
  const others = money.filter((m) => m.currency !== goal.currency && m.collected)
  return (
    <div className={cn(CARD, SPLIT, "lg:col-span-3")}>
      <div className={FIRST}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-card-title">
            Money goal
            <MetricInfo label="the money goal">
              Payments received on recruitment and HR services income, against the income target for the same dates. Currencies are never
              added together.
            </MetricInfo>
          </h2>
          <span className={cn("inline-flex h-9 items-center gap-2 rounded-full px-4 text-base font-semibold", tone)}>
            <Icon aria-hidden className="size-4" />
            {GOAL_WORDS[goal.state]}
          </span>
        </div>
        <p className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 max-md:mt-1">
          <span className="max-w-full min-w-0 text-4xl font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums sm:text-5xl">
            {amount(goal.got)}
          </span>
          <span className="text-lg text-muted-foreground">
            {goal.goal > 0 ? (
              <>
                got of <b className="font-semibold text-foreground tabular-nums">{amount(goal.goal)}</b>
              </>
            ) : (
              "got so far"
            )}
            <span className="text-base md:hidden"> · {period}</span>
          </span>
        </p>
        {goal.goal > 0 && (
          <TargetBar
            actual={goal.got}
            target={goal.goal}
            pace={goal.daysLeft ? goal.pace : undefined}
            phoneBarOnly
            format={(n) => formatMoney(n, goal.currency, { compact: true })}
          />
        )}
        <p className="mt-4 text-base max-md:mt-2">
          {goal.state === "none" ? (
            href ? (
              <Link href={href} className="font-medium text-primary underline underline-offset-4">
                Set a money goal
              </Link>
            ) : (
              "No money goal is set for these dates."
            )
          ) : goal.state === "done" ? (
            <>
              <b className="font-semibold tabular-nums">{amount(goal.got - goal.goal)}</b> more than the goal. Well done!
            </>
          ) : (
            <>
              <b className="font-semibold tabular-nums">{amount(goal.left)}</b>{" "}
              {goal.daysLeft
                ? `to go, ${goal.daysLeft === 1 ? "today is the last day" : `${formatInt(goal.daysLeft)} days left`}`
                : "short of the goal"}
            </>
          )}
          {(goal.state !== "none" || !href) && (
            <>
              {" "}
              <Link
                href={`/dashboard/income?${dates}`}
                className="font-medium whitespace-nowrap text-primary underline-offset-4 hover:underline focus-visible:underline"
              >
                Open income
              </Link>
            </>
          )}
        </p>
      </div>
      <div className="mt-auto pt-3 text-caption text-muted-foreground max-lg:order-2 max-lg:px-1 max-lg:pt-0 max-lg:text-sm">
        <p>
          Recruitment and HR services.
          {others.length > 0 && ` Also ${others.map((m) => formatMoney(m.collected, m.currency)).join(" and ")}.`}
          {bd && (
            <Suspense fallback={<span aria-hidden className="block h-10 lg:h-4" />}>
              <PlusBd bd={bd} goal={goal} />
            </Suspense>
          )}
        </p>
        <Suspense fallback={<div aria-hidden className="h-11 lg:h-9" />}>
          <UnpaidLine unpaid={unpaid} />
        </Suspense>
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
    <p className="pt-1">
      {open.map((x) => (
        <span key={x.currency} className="block">
          Not paid yet, right now: <b className="font-semibold text-foreground tabular-nums">{formatMoney(x.all, x.currency)}</b>
          {withBd
            ? ` (recruitment and HR services ${formatMoney(x.own, x.currency)}, Business Development ${formatMoney(x.bd, x.currency)})`
            : " (recruitment and HR services)"}
        </span>
      ))}
      {missing && "Unpaid Business Development invoices could not be loaded."}
    </p>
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

async function NextUp({ actions }: { actions: Promise<{ list: NextAction[]; missing?: boolean }> }) {
  const { list, missing } = await actions
  const [first, ...rest] = list
  const soon = rest.slice(0, 2)
  const later = rest.slice(2)
  return (
    <div className={cn(CARD, SPLIT, "gap-4 lg:col-span-2")}>
      <div className={cn(FIRST, "flex flex-1 flex-col gap-4 max-lg:gap-2")}>
        <h2 className="text-card-title">Do this next</h2>
        {first ? (
          <div className="grid gap-4 max-md:gap-3">
            <div>
              <p className={cn("text-2xl leading-8 font-semibold tracking-tight text-balance", first.late && "text-destructive")}>
                {first.title}
              </p>
              <p className="mt-1 text-body-sm text-muted-foreground max-lg:text-sm">{first.why}</p>
            </div>
            <Link href={first.href} className={buttonVariants({ size: "lg", className: "w-full max-md:h-14 max-md:text-lg" })}>
              {first.button}
              <ArrowRightIcon />
            </Link>
          </div>
        ) : (
          <div className="grid flex-1 place-content-center justify-items-center gap-2 py-4 text-center">
            <CircleCheckIcon aria-hidden className="size-10 text-success" />
            <p className="text-xl font-semibold">Nothing due today</p>
            <p className="text-body-sm text-muted-foreground">
              No calls to make and no payments to ask for. A person shows up here on the day you planned to call them.
            </p>
          </div>
        )}
        {missing && (
          <p className="text-caption text-muted-foreground">Business Development work could not be loaded. Reload the page to see it.</p>
        )}
      </div>
      {rest.length > 0 && (
        <div className="-mx-2 border-t border-border pt-2 max-lg:order-1 max-lg:mx-0 max-lg:rounded-2xl max-lg:border max-lg:bg-card max-lg:p-2 max-lg:shadow-card">
          <p aria-hidden className="px-2 pt-1 text-card-title lg:hidden">
            After that
          </p>
          <ul aria-label="After that">{soon.map(waitingItem)}</ul>
          {later.length > 0 && (
            <details className="group">
              <summary className={cn(WAITING, "cursor-pointer list-none text-primary group-open:hidden [&::-webkit-details-marker]:hidden")}>
                Show {later.length} more
              </summary>
              <ul aria-label="Later">{later.map(waitingItem)}</ul>
            </details>
          )}
        </div>
      )}
    </div>
  )
}

const WAITING =
  "flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 text-label transition-colors max-md:text-base outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
const waitingItem = (a: NextAction) => (
  <li key={a.id}>
    <Link href={a.href} title={a.why} className={WAITING}>
      <span className="min-w-0">{a.title}</span>
      <ArrowRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  </li>
)
