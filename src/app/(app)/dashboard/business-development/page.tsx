import { formatDate } from "@/lib/dates"
import { can } from "@/lib/permissions"
import { isPartEnabledFor } from "@/lib/modules/access"
import { requirePage } from "@/lib/session"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdLink, BdPage, buttonClass, BdAddAction } from "@/components/business-development/shared"
import { dashboardData } from "@/lib/business-development/service"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { BdCharts } from "./bd-charts"
import { cn } from "@/lib/utils"

export const metadata = { title: "Business Development" }

export default function BusinessDevelopmentPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={2} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await requirePage("bd:view")
  const [data, partEnabled] = await Promise.all([
    dashboardData(),
    can(user.role, "bd:manage") ? isPartEnabledFor(user, "bd-companies") : Promise.resolve(false),
  ])
  const canAdd = can(user.role, "bd:manage") && partEnabled
  // [label, value, link, what it means, tone when the number needs attention]
  const metrics: [string, number, string, string, "warn" | "alert" | null][] = [
    ["New enquiries", data.counts.new, "/dashboard/enquiries", "Not contacted yet", null],
    ["Interested", data.counts.interested, "/dashboard/enquiries?status=Interested", "Keen - send a quote", null],
    ["Not interested", data.counts.notInterested, "/dashboard/enquiries?status=Not+Interested", "Said no", null],
    ["Closed - no response", data.counts.closedNoResponse, "/dashboard/enquiries?status=Closed+-+No+Response", "Never replied", null],
    ["Due today", data.counts.dueToday, "/dashboard/enquiries?queue=due", "Follow-ups to do today", "warn"],
    ["Overdue follow-ups", data.counts.overdue, "/dashboard/enquiries?queue=overdue", "Missed - call back now", "alert"],
    ["Quotes sent", data.counts.quotesSent, "/dashboard/quotations?status=Sent", "Waiting for the client", null],
    ["Quotes accepted", data.counts.quotesAccepted, "/dashboard/quotations?status=Accepted", "Won - start the work", null],
    ["Work in progress", data.counts.workInProgress, "/dashboard/work?status=In+Progress", "Being delivered now", null],
    ["Work completed", data.counts.workCompleted, "/dashboard/work?status=Completed", "Done - ready to invoice", null],
  ]
  return (
    <BdPage
      title="Business Development"
      subtitle={`Live pipeline and financial balances · ${formatDate(data.today)}`}
      action={canAdd ? <BdAddAction href="/dashboard/companies#add-company">Add company</BdAddAction> : undefined}
    >
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>a]:shrink-0 [&>a]:whitespace-nowrap max-sm:[&>a]:min-h-9 max-sm:[&>a]:px-3.5">
        <Link className={buttonClass} href="/dashboard/companies">
          Companies
        </Link>
        <Link className={buttonClass} href="/dashboard/enquiries">
          Enquiries
        </Link>
        <Link className={buttonClass} href="/dashboard/quotations">
          Quotations
        </Link>
        <Link className={buttonClass} href="/dashboard/work">
          Work
        </Link>
        <Link className={buttonClass} href="/dashboard/invoices">
          Invoices
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
        {metrics.map(([label, value, href, hint, tone]) => {
          const hot = tone && value > 0
          return (
            <Link
              href={href}
              key={label}
              className={cn(
                "flex min-w-0 flex-col gap-1 rounded-xl border bg-card px-3.5 py-3 transition-colors hover:bg-muted/40 sm:gap-1.5 sm:px-5 sm:py-4",
                hot && (tone === "alert" ? "border-destructive/40" : "border-warning/40"),
              )}
            >
              <span className="line-clamp-2 min-h-[2lh] text-caption font-medium text-muted-foreground sm:min-h-0 sm:text-sm sm:font-normal">
                {label}
              </span>
              <span
                className={cn(
                  "text-2xl leading-none sm:text-3xl font-semibold tabular-nums",
                  hot && (tone === "alert" ? "text-destructive" : "text-warning"),
                )}
              >
                {value}
              </span>
              <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground/80 sm:text-xs">{hint}</span>
            </Link>
          )
        })}
      </div>
      <BdCharts d={{ currencies: data.currencies, ...data.charts }} />
      <div className="grid gap-4 lg:grid-cols-2">
        <BdCard title="Finance by currency">
          {!data.financial.length ? (
            <p className="text-sm text-muted-foreground">No invoices or quotations yet.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.financial.map((x) => (
                <div className="rounded-lg border p-4" key={x.currency}>
                  <h2 className="font-semibold">{x.currency}</h2>
                  <dl className="mt-3 grid gap-2 text-sm">
                    <div className="flex justify-between">
                      <dt>Invoiced</dt>
                      <dd>{formatMinorAmount(x.invoicedMinor, x.currency)}</dd>
                    </div>
                    <div className="flex justify-between">
                      <dt>Collected today</dt>
                      <dd>{formatMinorAmount(x.collectedMinor, x.currency)}</dd>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <dt>Outstanding</dt>
                      <dd>{formatMinorAmount(x.outstandingMinor, x.currency)}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          )}
        </BdCard>
        <BdCard title="Settings rows">
          <p className="text-sm text-muted-foreground">Manage lead sources and service types as database settings.</p>
          <BdLink href="/dashboard/business-development/settings">Open BD settings</BdLink>
        </BdCard>
      </div>
    </BdPage>
  )
}
