import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatMinorAmount } from "@/lib/business-development/rules"
import type { bdReport } from "@/lib/business-development/service"
import { formatInt } from "@/lib/format"

type Report = Awaited<ReturnType<typeof bdReport>>
type Stat = readonly [label: string, value: number, alert?: boolean]

export function BdMISBlock({ report }: { report: Report }) {
  const { enquiries, followUps, quotations, work, invoices } = report
  const groups: { title: string; stats: Stat[] }[] = [
    { title: "Enquiries", stats: [["Enquiries received", enquiries.received], ["Interested", enquiries.interested], ["Not interested", enquiries.notInterested], ["Closed - no response", enquiries.closedNoResponse]] },
    { title: "Follow-ups", stats: [["Follow-ups completed", followUps.completed], ["Due at period end", followUps.due], ["Overdue follow-ups", followUps.overdue, followUps.overdue > 0]] },
    { title: "Quotations", stats: [["Quotes created", quotations.created], ["Quotes sent", quotations.sent], ["Quotes accepted", quotations.accepted], ["Quotes rejected", quotations.rejected]] },
    { title: "Work and invoices", stats: [["Work started", work.started], ["Work completed", work.completed], ["Invoiced", invoices.issued], ["Overdue invoices", invoices.overdue, invoices.overdue > 0]] },
  ]
  return (
    <section aria-label="Business Development MIS" className="grid gap-4">
      <div>
        <h2 className="text-xl font-semibold">Business Development</h2>
        <p className="text-sm text-muted-foreground">
          Independent company enquiry, service, work and payment records · {report.period.from} to {report.period.to}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 *:min-w-0">
        {groups.map((g) => (
          <Card key={g.title} size="sm">
            <CardHeader>
              <CardTitle className="text-overline text-muted-foreground uppercase">{g.title}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-2">
                {g.stats.map(([label, value, alert]) => (
                  <div key={label} className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className={alert ? "font-semibold text-destructive tabular-nums" : "font-semibold tabular-nums"}>{formatInt(value)}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 *:min-w-0 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Finance by currency</CardTitle>
            <CardDescription>Collections use payment date; outstanding is a balance at period end.</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Currency</TableHead>
                  <TableHead className="text-right">Invoiced</TableHead>
                  <TableHead className="text-right">Collected</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.finance.map((x) => (
                  <TableRow key={x.currency}>
                    <TableCell className="font-medium">{x.currency}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMinorAmount(x.invoicedMinor, x.currency)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMinorAmount(x.collectedMinor, x.currency)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{formatMinorAmount(x.outstandingMinor, x.currency)}</TableCell>
                  </TableRow>
                ))}
                {!report.finance.length && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={4} className="h-16 text-center text-muted-foreground">
                      No BD finance records.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Source, service and employee</CardTitle>
            <CardDescription>Enquiries received during this period.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-3">
            {([["Lead source", report.bySource], ["Service", report.byService], ["Employee", report.byEmployee]] as const).map(([title, rows]) => (
              <div key={title} className="min-w-0">
                <h3 className="mb-2 text-overline text-muted-foreground uppercase">{title}</h3>
                {rows.length ? (
                  <ul className="grid gap-1.5">
                    {rows.map((x) => (
                      <li className="flex justify-between gap-2" key={x.name}>
                        <span className="min-w-0 break-words">{x.name}</span>
                        <strong className="tabular-nums">{x.count}</strong>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">No records.</p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </section>
  )
}
