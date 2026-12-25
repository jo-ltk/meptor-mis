import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"

import { Badge } from "@/components/ui/badge"
import { Disclosure } from "@/components/sdk/disclosure"
import { Panel } from "@/components/sdk/surface"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatMinorAmount } from "@/lib/business-development/rules"
import type { bdReport } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { formatInt } from "@/lib/format"

type Report = Awaited<ReturnType<typeof bdReport>>
type Stat = readonly [label: string, value: number, alert?: boolean, meaning?: string]

/**
 * Business Development inside the Weekly / Monthly MIS: secondary to the Google / Meta lead story, so it is
 * collapsed by default. Overdue follow-ups and invoices stay visible as badges in the header.
 */
export function BdMISBlock({ report }: { report: Report }) {
  const { enquiries, followUps, quotations, work, invoices } = report
  const groups: { title: string; stats: Stat[] }[] = [
    {
      title: "Enquiries",
      stats: [
        ["Enquiries received", enquiries.received],
        ["Interested", enquiries.interested],
        ["Not interested", enquiries.notInterested],
        ["Closed - no response", enquiries.closedNoResponse],
      ],
    },
    {
      title: "Follow-ups",
      stats: [
        ["Follow-ups completed", followUps.completed],
        ["Due at period end", followUps.due, false, "open follow-ups dated up to the last day of the period"],
        ["Overdue follow-ups", followUps.overdue, followUps.overdue > 0],
      ],
    },
    {
      title: "Quotations",
      stats: [
        ["Quotes created", quotations.created],
        ["Quotes sent", quotations.sent, false, "marked as sent in this period, even if since accepted or rejected"],
        ["Quotes accepted", quotations.accepted],
        ["Quotes rejected", quotations.rejected],
      ],
    },
    {
      title: "Work and invoices",
      stats: [
        ["Work started", work.started],
        ["Work completed", work.completed],
        ["Invoiced", invoices.issued],
        ["Overdue invoices", invoices.overdue, invoices.overdue > 0],
      ],
    },
  ]
  const dimensions = [
    { value: "source", label: "Lead source", rows: report.bySource },
    { value: "service", label: "Service", rows: report.byService },
    { value: "employee", label: "Employee", rows: report.byEmployee },
  ] as const
  const badges = (
    <>
      {followUps.overdue > 0 && (
        <Badge variant="destructive">
          {formatInt(followUps.overdue)} overdue {followUps.overdue === 1 ? "follow-up" : "follow-ups"}
        </Badge>
      )}
      {invoices.overdue > 0 && (
        <Badge variant="destructive">
          {formatInt(invoices.overdue)} overdue {invoices.overdue === 1 ? "invoice" : "invoices"}
        </Badge>
      )}
    </>
  )
  return (
    <Disclosure
      id="business-development"
      title="Business Development"
      badges={badges}
      summary={`Company enquiries, quotations, work and payments · ${formatInt(enquiries.received)} ${enquiries.received === 1 ? "enquiry" : "enquiries"} received · ${formatDate(report.period.from)} to ${formatDate(report.period.to)} · separate from the Google / Meta lead figures`}
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 *:min-w-0">
        {groups.map((g) => (
          <section key={g.title} className="rounded-xl border bg-card p-4 text-sm shadow-card">
            <h3 className="mb-3 text-overline text-muted-foreground uppercase">{g.title}</h3>
            <dl className="grid gap-2">
              {g.stats.map(([label, value, alert, meaning]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">
                    {label}
                    {meaning && <span className="block text-caption">{meaning}</span>}
                  </dt>
                  <dd className={alert ? "font-semibold text-destructive tabular-nums" : "font-semibold tabular-nums"}>
                    {formatInt(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <div className="grid gap-4 *:min-w-0 xl:grid-cols-2">
        <Panel
          title="Finance by currency"
          description="Quoted is non-draft quotations by quote date; payments received is gross cash in (net of reversals); collected is the part allocated to invoices; outstanding is everything billed and not paid, whenever it was billed."
        >
          <Table stack>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="px-2 sm:px-4">
                  Currency
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                  Quoted
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                  Invoiced
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                  Payments received
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                  Collected (allocated)
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4 text-right">
                  {report.outstandingIsNow ? "Outstanding right now" : "Outstanding at period end"}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.finance.map((x) => (
                <TableRow key={x.currency}>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 font-medium">{x.currency}</TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">
                    {formatMinorAmount(x.quotedMinor, x.currency)}
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">
                    {formatMinorAmount(x.invoicedMinor, x.currency)}
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">
                    {formatMinorAmount(x.paymentsReceivedMinor, x.currency)}
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">
                    {formatMinorAmount(x.collectedMinor, x.currency)}
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right font-semibold">
                    {formatMinorAmount(x.outstandingMinor, x.currency)}
                  </TableCell>
                </TableRow>
              ))}
              {!report.finance.length && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 h-16 text-center text-muted-foreground">
                    No BD finance records.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Panel>
        <Panel title="Source, service and employee" description="Enquiries received during this period.">
          <Tabs defaultValue={dimensions[0].value} className="flex min-w-0 flex-col gap-3">
            <TabsList
              aria-label="Enquiry breakdown"
              className="inline-flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-border bg-card p-1 max-sm:grid max-sm:w-full max-sm:grid-cols-3 max-sm:[&>*]:h-11 max-sm:[&>*]:px-1"
            >
              {dimensions.map((d) => (
                <TabsTab
                  key={d.value}
                  value={d.value}
                  className="inline-flex h-8 cursor-default items-center justify-center gap-1.5 rounded-full px-3 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-selected:bg-primary aria-selected:text-primary-foreground aria-selected:hover:bg-primary"
                >
                  {d.label}
                  <span className="tabular-nums opacity-70">{formatInt(d.rows.length)}</span>
                </TabsTab>
              ))}
            </TabsList>
            {dimensions.map((d) => (
              <TabsPanel key={d.value} value={d.value} className="min-w-0">
                <Table stack>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col" className="px-2 sm:px-4">
                        {d.label}
                      </TableHead>
                      <TableHead scope="col" className="px-2 sm:px-4 text-right">
                        Enquiries
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.rows.map((x) => (
                      <TableRow key={x.id}>
                        <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 whitespace-normal break-words">{x.name}</TableCell>
                        <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right font-semibold">
                          {formatInt(x.count)}
                        </TableCell>
                      </TableRow>
                    ))}
                    {!d.rows.length && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={2} className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 h-16 text-center text-muted-foreground">
                          No records.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TabsPanel>
            ))}
          </Tabs>
        </Panel>
      </div>
    </Disclosure>
  )
}
