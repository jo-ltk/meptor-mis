"use client"

import { HandCoinsIcon, HourglassIcon, CalendarDaysIcon, TargetIcon } from "lucide-react"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { Button } from "@/components/ui/button"
import { formatMoney, formatPct } from "@/lib/format"
import { useIncomeLive } from "./income-live"
import { useTargetLive } from "./target-live"
import type { TargetRow } from "./income-client"

/** One currency's money, every source together. `own` is the recruitment and HR ledger; `bd` is Business Development payments. */
export type MoneyTotals = {
  currency: string
  recruitment: number
  hr: number
  own: number
  bd: number
  unpaidOwn: number
  unpaidBd: number
  proposed: number
  expected: number
  monthOwn: number
  monthBd: number
}

/**
 * The four figures that answer "how much money" at a glance. They always count everything, whichever filter the list below is on.
 * Amounts in different currencies are never added: the first is large, the others are named under it.
 */
export function MoneyCards({
  totals,
  withBd,
  bdUnpaidMissing,
  monthName,
  target,
  goals,
  canSetGoals,
}: {
  totals: MoneyTotals[]
  withBd: boolean
  /** Business Development money still to collect could not be read. */
  bdUnpaidMissing: boolean
  monthName: string
  /** The goal of this period in the first currency; 0 = none. */
  target: number
  /** Goals of this period in the first currency. */
  goals: TargetRow[]
  canSetGoals: boolean
}) {
  const live = useIncomeLive()
  const { ask, pending: goalsPending } = useTargetLive()
  const changing = live.pending.size > 0
  const rows = totals.map((t) => {
    // A record saved on this screen changes the figures at once; only its difference applies to the all-source total.
    const own = live.figures({ proposed: t.proposed, expected: t.expected, outstanding: t.unpaidOwn, collected: t.own }, t.currency)
    return { ...t, own: own.collected, unpaidOwn: own.outstanding, proposed: own.proposed, expected: own.expected }
  })
  const [first, ...rest] = rows
  const money = (n: number) => formatMoney(n, first.currency)
  const also = (value: (t: MoneyTotals) => number) => rest.map((t) => ` · ${formatMoney(value(t), t.currency)}`).join("")
  const part = (n: number) => (changing ? "…" : money(n))
  const sources = withBd ? "Recruitment, HR and Business Development" : "Recruitment and HR"
  const got = first.own + first.bd
  const done = target ? (got / target) * 100 : 0
  const toGo = Math.max(target - got, 0)
  return (
    <div className="grid gap-4 *:min-w-0 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard
        roll
        icon={HandCoinsIcon}
        hue={160}
        label="Money received"
        value={money(first.own + first.bd)}
        comparison={`In the chosen period${also((t) => t.own + t.bd)}`}
        footer={[
          { label: "Recruitment", value: part(first.recruitment) },
          { label: "HR", value: part(first.hr) },
          ...(withBd ? [{ label: "Business Dev.", value: money(first.bd) }] : []),
        ]}
      />
      <KpiCard
        roll
        icon={HourglassIcon}
        hue={60}
        label="Money to collect"
        value={money(first.unpaidOwn + first.unpaidBd)}
        comparison={
          bdUnpaidMissing
            ? "Business Development could not be loaded. Reload to try again."
            : `Billed, not paid yet${also((t) => t.unpaidOwn + t.unpaidBd)}`
        }
        footer={[
          ...(withBd
            ? [
                { label: "Recruitment + HR", value: money(first.unpaidOwn) },
                { label: "Business Dev.", value: money(first.unpaidBd) },
              ]
            : []),
          { label: "Not billed yet", value: money(first.proposed + first.expected) },
        ]}
      />
      <KpiCard
        roll
        icon={CalendarDaysIcon}
        hue={230}
        label="This month"
        value={changing ? "…" : money(first.monthOwn + first.monthBd)}
        comparison={`Received in ${monthName}${also((t) => t.monthOwn + t.monthBd)}`}
        footer={[
          { label: "Recruitment + HR", value: part(first.monthOwn) },
          ...(withBd ? [{ label: "Business Dev.", value: money(first.monthBd) }] : []),
        ]}
      />
      <KpiCard
        icon={TargetIcon}
        hue={300}
        label="Goal progress"
        meta={
          canSetGoals &&
          (goals.length > 1 ? (
            <Button variant="outline" size="sm" nativeButton={false} render={<a href="#goals" />}>
              Edit goals
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => ask(goals[0] ?? "new")}>
              {goals.length ? "Edit goal" : "Set goal"}
            </Button>
          ))
        }
        value={goalsPending.size ? "…" : target ? formatPct(done) : "No goal yet"}
        comparison={
          goalsPending.size ? (
            "Updating the goal…"
          ) : target ? (
            toGo ? (
              <>
                <b>{money(toGo)}</b> more to go
              </>
            ) : (
              <b>Goal reached</b>
            )
          ) : canSetGoals ? (
            "Press Set goal to see how far you are."
          ) : (
            "Ask your manager to set a goal."
          )
        }
        target={target && !goalsPending.size ? { actual: got, target, name: "Goal", format: money } : null}
        footer={[{ label: "Counts", value: sources }]}
      />
    </div>
  )
}
