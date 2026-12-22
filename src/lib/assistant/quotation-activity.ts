/**
 * Quotations created, sent, accepted and rejected in a period: the same report the Weekly and Monthly MIS print, so the assistant can never
 * give another number. The report opens its own transaction; do not call this inside one (one connection per instance).
 */
import { bdReport } from "@/lib/business-development/service"
import { formatInt } from "@/lib/format"
import type { MisEngine } from "@/lib/reporting/engine"
import { resolvePeriod, type Retrieval } from "./retrieve"
import type { Plan } from "./schema"

const BASIS = {
  created: "by quotation date",
  sent: "marked as sent in that period, even if since accepted or rejected",
  accepted: "accepted in that period",
  rejected: "dated in that period and now rejected",
} as const

export async function quotationActivity(m: MisEngine, plan: Plan, employee: boolean): Promise<Retrieval> {
  const activity = plan.bdActivity ?? "created"
  const period = resolvePeriod(plan, m, null)
  const counts = (await bdReport(period?.range.from ?? "2000-01-01", period?.range.to ?? m.today)).quotations
  const label = period?.label ?? "total (any date)"
  const n = counts[activity]
  const others = (["created", "sent", "accepted", "rejected"] as const).filter((k) => k !== activity)
  return {
    facts: { scope: "Business Development quotations", period: label, asked: activity, basis: BASIS[activity], counts },
    records: [],
    links: [
      { label: "Open Quotations", href: "/dashboard/quotations" },
      { label: "Open Weekly MIS", href: "/dashboard/weekly" },
    ],
    total: n,
    summary:
      `${formatInt(n)} ${n === 1 ? "quotation" : "quotations"} ${activity} in ${label} (${BASIS[activity]}). ` +
      `Same period: ${others.map((k) => `${formatInt(counts[k])} ${k}`).join(", ")}. ` +
      `Business Development only${employee ? ", your own enquiries" : ""}; the same figures as the Weekly and Monthly MIS.`,
  }
}
