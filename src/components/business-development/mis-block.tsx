import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"

import { Badge } from "@/components/sdk/badge"
import { Disclosure } from "@/components/sdk/disclosure"
import { Panel } from "@/components/sdk/surface"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/sdk/table"
import { formatMinorAmount } from "@/lib/business-development/rules"
import type { bdReport } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { formatInt } from "@/lib/format"

type Report = Awaited<ReturnType<typeof bdReport>>
type Stat = readonly [label: string, value: number, alert?: boolean]

/**
 * Business Development inside the Weekly / Monthly MIS: secondary to the Google / Meta lead story, so it is
 * collapsed by default. Overdue follow-ups and invoices stay visible as badges in the header.
 */
export function BdMISBlock({ report }: { report: Report }) {
  const { enquiries, followUps, quotations, work, invoices } = report
  const groups: { title: string; stats: Stat[] }[] = [
    { title: "Enquiries", stats: [["Enquiries received", enquiries.received], ["Interested", enquiries.interested], ["Not interested", enquiries.notInterested], ["Closed - no response", enquiries.closedNoResponse]] },
    { title: "Follow-ups", stats: [["Follow-ups completed", followUps.completed], ["Due at period end", followUps.due], ["Overdue follow-ups", followUps.overdue, followUps.overdue > 0]] },
    { title: "Quotations", stats: [["Quotes created", quotations.created], ["Quotes sent", quotations.sent], ["Quotes accepted", quotations.accepted], ["Quotes rejected", quotations.rejected]] },
    { title: "Work and invoices", stats: [["Work started", work.started], ["Work completed", work.completed], ["Invoiced", invoices.issued], ["Overdue invoices", invoices.overdue, invoices.overdue > 0]] },
  ]
  const dimensions = [
    { value: "source", label: "Lead source", rows: report.bySource },
    { value: "service", label: "Service", rows: report.byService },
    { value: "employee", label: "Employee", rows: report.byEmployee },
  ] as const
  const badges = (
    <>
      {followUps.overdue > 0 && <Badge variant="destructive">{formatInt(followUps.overdue)} overdue follow-ups</Badge>}
      {invoices.overdue > 0 && <Badge variant="destructive">{formatInt(invoices.overdue)} overdue invoices</Badge>}
    </>
  )
  return (
    <Disclosure
      id="business-development"
      title="Business Development"
      badges={badges}
      summary={`Company enquiries, quotations, work and payments · ${formatInt(enquiries.received)} enquiries received · ${formatDate(report.period.from)} to ${formatDate(report.period.to)} · separate from the Google / Meta lead figures`}
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 *:min-w-0">
        {groups.map((g) => (
          <section key={g.title} className="rounded-xl border bg-card p-4 text-sm shadow-card">
            <h3 className="mb-3 text-overline text-muted-foreground uppercase">{g.title}</h3>
            <dl className="grid gap-2">
              {g.stats.map(([label, value, alert]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className={alert ? "font-semibold text-destructive tabular-nums" : "font-semibold tabular-nums"}>{formatInt(value)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <div className="grid gap-4 *:min-w-0 xl:grid-cols-2">
        <Panel title="Finance by currency" description="Collections use payment date; outstanding is a balance at period end.">
          <Table>
            <THead>
              <Tr>
                <Th>Currency</Th>
                <Th numeric>Invoiced</Th>
                <Th numeric>Collected</Th>
                <Th numeric>Outstanding</Th>
              </Tr>
            </THead>
            <TBody>
              {report.finance.map((x) => (
                <Tr key={x.currency}>
                  <Td className="font-medium">{x.currency}</Td>
                  <Td numeric>{formatMinorAmount(x.invoicedMinor, x.currency)}</Td>
                  <Td numeric>{formatMinorAmount(x.collectedMinor, x.currency)}</Td>
                  <Td numeric className="font-semibold">{formatMinorAmount(x.outstandingMinor, x.currency)}</Td>
                </Tr>
              ))}
              {!report.finance.length && (
                <Tr className="hover:bg-transparent">
                  <Td colSpan={4} className="h-16 text-center text-muted-foreground">
                    No BD finance records.
                  </Td>
                </Tr>
              )}
            </TBody>
          </Table>
        </Panel>
        <Panel title="Source, service and employee" description="Enquiries received during this period.">
          <Tabs defaultValue={dimensions[0].value} className="flex min-w-0 flex-col gap-3">
            <TabsList aria-label="Enquiry breakdown" className="inline-flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-border bg-card p-1">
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
                <Table>
                  <THead>
                    <Tr>
                      <Th>{d.label}</Th>
                      <Th numeric>Enquiries</Th>
                    </Tr>
                  </THead>
                  <TBody>
                    {d.rows.map((x) => (
                      <Tr key={x.id}>
                        <Td className="whitespace-normal break-words">{x.name}</Td>
                        <Td numeric className="font-semibold">{formatInt(x.count)}</Td>
                      </Tr>
                    ))}
                    {!d.rows.length && (
                      <Tr className="hover:bg-transparent">
                        <Td colSpan={2} className="h-16 text-center text-muted-foreground">
                          No records.
                        </Td>
                      </Tr>
                    )}
                  </TBody>
                </Table>
              </TabsPanel>
            ))}
          </Tabs>
        </Panel>
      </div>
    </Disclosure>
  )
}
