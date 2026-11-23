import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdLink, BdPage, buttonClass } from "@/components/business-development/shared"
import { dashboardData } from "@/lib/business-development/service"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { BdCharts } from "./bd-charts"
import { cn } from "@/lib/utils"

export const metadata={title:"Business Development"}

export default function BusinessDevelopmentPage(){
  return <Suspense fallback={<PageSkeleton cards={4} charts={2} />}><Content /></Suspense>
}

async function Content(){
  const data=await dashboardData()
  // [label, value, link, what it means, tone when the number needs attention]
  const metrics:[string,number,string,string,"warn"|"alert"|null][]=[
    ["New enquiries",data.counts.new,"/enquiries","Not contacted yet",null],
    ["Interested",data.counts.interested,"/enquiries?status=Interested","Keen - send a quote",null],
    ["Not interested",data.counts.notInterested,"/enquiries?status=Not+Interested","Said no",null],
    ["Closed - no response",data.counts.closedNoResponse,"/enquiries?status=Closed+-+No+Response","Never replied",null],
    ["Due today",data.counts.dueToday,"/enquiries?queue=due","Follow-ups to do today","warn"],
    ["Overdue follow-ups",data.counts.overdue,"/enquiries?queue=overdue","Missed - call back now","alert"],
    ["Quotes sent",data.counts.quotesSent,"/quotations?status=Sent","Waiting for the client",null],
    ["Quotes accepted",data.counts.quotesAccepted,"/quotations?status=Accepted","Won - start the work",null],
    ["Work in progress",data.counts.workInProgress,"/work?status=In+Progress","Being delivered now",null],
    ["Work completed",data.counts.workCompleted,"/work?status=Completed","Done - ready to invoice",null],
  ]
  return <BdPage title="Business Development" subtitle={`Live pipeline and financial balances · ${data.today}`}>
    <div className="flex flex-wrap gap-2"><Link className={buttonClass} href="/companies">Companies</Link><Link className={buttonClass} href="/enquiries">Enquiries</Link><Link className={buttonClass} href="/quotations">Quotations</Link><Link className={buttonClass} href="/work">Work</Link><Link className={buttonClass} href="/invoices">Invoices</Link></div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{metrics.map(([label,value,href,hint,tone])=>{const hot=tone&&value>0;return <Link href={href} key={label} className={cn("flex flex-col gap-1.5 rounded-xl border bg-card px-5 py-4 transition-colors hover:bg-muted/40",hot&&(tone==="alert"?"border-destructive/40":"border-warning/40"))}><span className="text-sm text-muted-foreground">{label}</span><span className={cn("text-3xl leading-none font-semibold tabular-nums",hot&&(tone==="alert"?"text-destructive":"text-warning"))}>{value}</span><span className="text-xs text-muted-foreground/80">{hint}</span></Link>})}</div>
    <BdCharts d={{ currencies: data.currencies, ...data.charts }} />
    <div className="grid gap-4 lg:grid-cols-2">
      <BdCard title="Finance by currency">
        {!data.financial.length?<p className="text-sm text-muted-foreground">No invoices or quotations yet.</p>:<div className="grid gap-3 sm:grid-cols-2">{data.financial.map((x)=><div className="rounded-lg border p-4" key={x.currency}><h2 className="font-semibold">{x.currency}</h2><dl className="mt-3 grid gap-2 text-sm"><div className="flex justify-between"><dt>Invoiced</dt><dd>{formatMinorAmount(x.invoicedMinor,x.currency)}</dd></div><div className="flex justify-between"><dt>Collected today</dt><dd>{formatMinorAmount(x.collectedMinor,x.currency)}</dd></div><div className="flex justify-between font-semibold"><dt>Outstanding</dt><dd>{formatMinorAmount(x.outstandingMinor,x.currency)}</dd></div></dl></div>)}</div>}
      </BdCard>
      <BdCard title="Settings rows"><p className="text-sm text-muted-foreground">Manage lead sources and service types as database settings.</p><BdLink href="/business-development/settings">Open BD settings</BdLink></BdCard>
    </div>
  </BdPage>
}
