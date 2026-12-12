import { MinusIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react"
import { formatInt, formatMoney, formatPct, pctChange } from "@/lib/format"
import type { DashboardSummary } from "@/lib/reporting/reports"
import { cn } from "@/lib/utils"

type Tone = "up" | "down" | "flat"
type Item = { tone: Tone; text: React.ReactNode }

/** ±5% counts as "steady" so small wobbles don't read as news. */
const toneOf = (change: number | null): Tone => (change === null || Math.abs(change) < 5 ? "flat" : change > 0 ? "up" : "down")

const ICON = { up: TrendingUpIcon, down: TrendingDownIcon, flat: MinusIcon }
const TONE = { up: "text-success", down: "text-destructive", flat: "text-muted-foreground" }

function changeWords(change: number | null, prev: number) {
  if (change === null) return prev === 0 ? "none in the previous period" : null
  if (Math.abs(change) < 0.05) return "same as the previous period"
  return `${change > 0 ? "up" : "down"} ${formatPct(Math.abs(change))} on the previous period`
}

/** Up to three plain-language sentences built from the dashboard figures – the story before the numbers. */
export function glanceItems(d: DashboardSummary): Item[] {
  const k = d.kpis
  const items: Item[] = []

  const total = k.candidateEnquiries.value + k.employerEnquiries.value + k.hrEnquiries.value
  const prevTotal = k.candidateEnquiries.previous + k.employerEnquiries.previous + k.hrEnquiries.previous
  const change = pctChange(total, prevTotal)
  const words = changeWords(change, prevTotal)
  items.push({
    tone: toneOf(change),
    text: (
      <>
        <b>{formatInt(total)}</b> {total === 1 ? "enquiry" : "enquiries"}
        {words && `, ${words}`}
      </>
    ),
  })

  const sourceTotal = d.platformTotals.reduce((a, p) => a + p.enquiries, 0)
  const lead = [...d.platformTotals].filter((p) => p.platform !== "other").sort((a, b) => b.enquiries - a.enquiries)[0]
  if (lead && lead.enquiries > 0 && sourceTotal > 0) {
    items.push({
      tone: "flat",
      text: (
        <>
          <b>{lead.label}</b> brought <b>{formatPct((lead.enquiries / sourceTotal) * 100)}</b> of enquiries
        </>
      ),
    })
  }

  const withTarget = d.money.find((m) => m.currency === d.baseCurrency && m.target) ?? d.money.find((m) => m.target)
  const base = d.money.find((m) => m.currency === d.baseCurrency) ?? d.money[0]
  if (withTarget?.achievement !== null && withTarget?.achievement !== undefined) {
    const a = withTarget.achievement
    items.push({
      tone: a >= 100 ? "up" : a >= 75 ? "flat" : "down",
      text: (
        <>
          Income at <b>{formatPct(a)}</b> of the {withTarget.currency} target
        </>
      ),
    })
  } else if (base) {
    const prev = d.moneyPrev.find((m) => m.currency === base.currency)?.collected ?? null
    const c = pctChange(base.collected, prev)
    items.push({
      tone: toneOf(c),
      text: (
        <>
          <b>{formatMoney(base.collected, base.currency)}</b> collected
          {c !== null && `, ${c >= 0 ? "up" : "down"} ${formatPct(Math.abs(c))}`}
        </>
      ),
    })
  } else if (k.conversionRate.value !== null) {
    items.push({
      tone: "flat",
      text: (
        <>
          <b>{formatPct(k.conversionRate.value)}</b> of enquiries converted
        </>
      ),
    })
  }
  return items
}

export function DashboardGlance({ d }: { d: DashboardSummary }) {
  const items = glanceItems(d)
  return (
    <section aria-label="This period at a glance" className="rounded-xl border bg-card px-5 py-4 shadow-card">
      <h2 className="mb-2 text-overline font-medium text-muted-foreground uppercase">This period at a glance</h2>
      <ul className="grid gap-x-6 gap-y-2 text-body-sm sm:grid-cols-2 lg:grid-cols-3">
        {items.map((it, i) => {
          const Icon = ICON[it.tone]
          return (
            <li key={i} className="flex min-w-0 items-start gap-2.5">
              <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", TONE[it.tone])} />
              <span className="min-w-0 text-foreground [&_b]:font-semibold [&_b]:tabular-nums">{it.text}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const TAKEAWAY: Record<Tone, { label: Record<"growth" | "outcome", string>; className: string }> = {
  up: { label: { growth: "Growing", outcome: "Improving" }, className: "bg-success-soft text-success" },
  down: { label: { growth: "Slowing", outcome: "Weaker" }, className: "bg-destructive/10 text-destructive" },
  flat: { label: { growth: "Steady", outcome: "Steady" }, className: "bg-muted text-muted-foreground" },
}

/** One-word verdict beside a section heading: compares a summed figure with the previous period. */
export function Takeaway({ value, previous, kind }: { value: number; previous: number; kind: "growth" | "outcome" }) {
  const change = pctChange(value, previous)
  if (change === null && value === 0) return null
  const tone = change === null ? "up" : toneOf(change)
  const t = TAKEAWAY[tone]
  return (
    <span
      className={cn("inline-flex h-[22px] items-center rounded-full px-2.5 text-xs font-medium", t.className)}
      title={change === null ? "Nothing in the previous period" : `${formatPct(Math.abs(change))} ${change >= 0 ? "up" : "down"} on the previous period`}
    >
      {t.label[kind]}
    </span>
  )
}
