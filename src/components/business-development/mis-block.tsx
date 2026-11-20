import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatMinorAmount } from "@/lib/business-development/rules"
import type { bdReport } from "@/lib/business-development/service"

type Report=Awaited<ReturnType<typeof bdReport>>
export function BdMISBlock({report}: {report:Report}){
  const {enquiries,followUps,quotations,work,invoices}=report
  const activity=[["Enquiries received",enquiries.received],["Interested",enquiries.interested],["Not interested",enquiries.notInterested],["Closed - no response",enquiries.closedNoResponse],["Follow-ups completed",followUps.completed],["Due at period end",followUps.due],["Overdue follow-ups",followUps.overdue],["Quotes created",quotations.created],["Quotes sent",quotations.sent],["Quotes accepted",quotations.accepted],["Quotes rejected",quotations.rejected],["Work started",work.started],["Work completed",work.completed],["Invoiced",invoices.issued],["Overdue invoices",invoices.overdue]] as const
  return <section aria-label="Business Development MIS" className="grid gap-4">
    <div><h2 className="text-xl font-semibold">Business Development</h2><p className="text-sm text-muted-foreground">Independent company enquiry, service, work and payment records · {report.period.from} to {report.period.to}</p></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{activity.map(([label,value])=><Card key={label}><CardContent className="p-4"><div className="text-sm text-muted-foreground">{label}</div><div className="mt-1 text-xl font-semibold">{value}</div></CardContent></Card>)}</div>
    <div className="grid gap-4 xl:grid-cols-2">
      <Card><CardHeader><CardTitle>Finance by currency</CardTitle><CardDescription>Collections use payment date; outstanding is a balance at period end.</CardDescription></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="pb-2">Currency</th><th className="pb-2 text-right">Invoiced</th><th className="pb-2 text-right">Collected</th><th className="pb-2 text-right">Outstanding</th></tr></thead><tbody>{report.finance.map((x)=><tr key={x.currency} className="border-t"><td className="py-2">{x.currency}</td><td className="text-right">{formatMinorAmount(x.invoicedMinor,x.currency)}</td><td className="text-right">{formatMinorAmount(x.collectedMinor,x.currency)}</td><td className="text-right font-medium">{formatMinorAmount(x.outstandingMinor,x.currency)}</td></tr>)}{!report.finance.length&&<tr><td colSpan={4} className="py-4 text-center text-muted-foreground">No BD finance records.</td></tr>}</tbody></table></div></CardContent></Card>
      <Card><CardHeader><CardTitle>Source, service and employee</CardTitle><CardDescription>Enquiries received during this period.</CardDescription></CardHeader><CardContent className="grid gap-4 md:grid-cols-3">{([["Lead source",report.bySource],["Service",report.byService],["Employee",report.byEmployee]] as const).map(([title,rows])=><div key={title}><h3 className="mb-2 text-sm font-medium">{title}</h3>{rows.length?<ul className="grid gap-1 text-sm">{rows.map((x)=><li className="flex justify-between gap-2" key={x.name}><span>{x.name}</span><strong>{x.count}</strong></li>)}</ul>:<p className="text-sm text-muted-foreground">No records.</p>}</div>)}</CardContent></Card>
    </div>
  </section>
}
