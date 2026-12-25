import { Suspense } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import { DealBoard } from "@/components/business-development/board"
import { BdPage } from "@/components/business-development/bd-page"
import { BdCard, BdLink } from "@/components/business-development/shared"
import { NewEnquiryButton } from "@/components/business-development/steps"
import { PageSkeleton } from "@/components/page-skeleton"
import { Disclosure } from "@/components/sdk/disclosure"
import { Badge } from "@/components/ui/badge"
import { bdAccess } from "@/lib/business-development/access"
import { BOARD_COLUMNS } from "@/lib/business-development/next-step"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { dashboardData } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { requirePage } from "@/lib/session"
import { cn } from "@/lib/utils"
import { BdCharts } from "./bd-charts"

export const metadata = { title: "Business Development" }

export default function BusinessDevelopmentPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={2} />}>
      <Content />
    </Suspense>
  )
}

const PAGE_OF = { quote: "/dashboard/enquiries", decide: "/dashboard/quotations", work: "/dashboard/work", collect: "/dashboard/invoices" }

async function Content() {
  const user = await requirePage("bd:view")
  const [data, access] = await Promise.all([dashboardData(), bdAccess(user)])
  const { counts } = data
  const has = (href: string) => access.tabs.some((t) => t.href === href)
  const calls = [
    { label: "Overdue calls", n: counts.overdue, queue: "overdue", tone: "border-destructive/40 bg-destructive-soft text-destructive" },
    { label: "Calls to make today", n: counts.dueToday, queue: "due", tone: "border-warning/40 bg-warning-soft text-warning" },
  ].filter((x) => x.n > 0 && has(PAGE_OF.quote))
  const metrics: [string, number, string][] = [
    ["New enquiries", counts.new, "/dashboard/enquiries?status=New"],
    ["Interested", counts.interested, "/dashboard/enquiries?status=Interested"],
    ["Not interested", counts.notInterested, "/dashboard/enquiries?status=Not+Interested"],
    ["Closed - no response", counts.closedNoResponse, "/dashboard/enquiries?status=Closed+-+No+Response"],
    ["Due today", counts.dueToday, "/dashboard/enquiries?queue=due"],
    ["Overdue follow-ups", counts.overdue, "/dashboard/enquiries?queue=overdue"],
    ["Quotes sent", counts.quotesSent, "/dashboard/quotations?status=Sent"],
    ["Quotes accepted", counts.quotesAccepted, "/dashboard/quotations?status=Accepted"],
    ["Work in progress", counts.workInProgress, "/dashboard/work?status=In+Progress"],
    ["Work completed", counts.workCompleted, "/dashboard/work?status=Completed"],
  ]
  return (
    <BdPage
      title="Business Development"
      subtitle={`Every open deal and what it needs next · ${formatDate(data.today)}`}
      access={access}
      section="/dashboard/business-development"
      action={access.can.manage && has("/dashboard/companies") && has(PAGE_OF.quote) ? <NewEnquiryButton /> : undefined}
    >
      {calls.length > 0 && (
        <nav aria-label="Calls to make" className="flex flex-wrap gap-2">
          {calls.map((x) => (
            <Link
              key={x.queue}
              href={`/dashboard/enquiries?queue=${x.queue}`}
              className={cn(
                "inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-label max-sm:min-h-11 max-sm:flex-1 max-sm:justify-center outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
                x.tone,
              )}
            >
              <span className="text-base font-semibold tabular-nums">{x.n}</span>
              {x.label}
            </Link>
          ))}
        </nav>
      )}
      <DealBoard board={data.board} can={access.can} today={data.today} columns={BOARD_COLUMNS.filter((k) => has(PAGE_OF[k]))} />
      <Disclosure
        title="Figures"
        summary="Counts, charts and money by currency"
        badges={data.financial.map((x) => (
          <Badge key={x.currency} variant="secondary">
            {formatMinorAmount(x.outstandingMinor, x.currency)} to collect
          </Badge>
        ))}
      >
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-3 lg:grid-cols-5">
          {metrics.map(([label, value, href]) => (
            <Link key={label} href={href} className="bg-card px-4 py-3 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
              <dt className="text-caption text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{value}</dd>
            </Link>
          ))}
        </dl>
        <BdCharts d={{ currencies: data.currencies, ...data.charts }} />
        <BdCard title="Finance by currency">
          {!data.financial.length ? (
            <p className="text-sm text-muted-foreground">No invoices or quotations yet.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {data.financial.map((x) => (
                <div className="rounded-lg border p-4" key={x.currency}>
                  <h3 className="font-semibold">{x.currency}</h3>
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
        <BdLink href="/dashboard/business-development/settings">Lead sources and service types</BdLink>
      </Disclosure>
    </BdPage>
  )
}
