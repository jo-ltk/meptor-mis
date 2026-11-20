import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdLink, BdPage, buttonClass } from "@/components/business-development/shared"
import { Card, CardContent } from "@/components/ui/card"
import { dashboardData } from "@/lib/business-development/service"
import { formatMinorAmount } from "@/lib/business-development/rules"

export const metadata={title:"Business Development"}

export default function BusinessDevelopmentPage(){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content /></Suspense>
}

async function Content(){
  const data=await dashboardData()
  const metrics=[
    ["New enquiries",data.counts.new,"/enquiries"],["Interested",data.counts.interested,"/enquiries?status=Interested"],["Not interested",data.counts.notInterested,"/enquiries?status=Not+Interested"],["Closed - no response",data.counts.closedNoResponse,"/enquiries?status=Closed+-+No+Response"],["Due today",data.counts.dueToday,"/enquiries?queue=due"],["Overdue follow-ups",data.counts.overdue,"/enquiries?queue=overdue"],["Quotes sent",data.counts.quotesSent,"/quotations?status=Sent"],["Quotes accepted",data.counts.quotesAccepted,"/quotations?status=Accepted"],["Work in progress",data.counts.workInProgress,"/work?status=In+Progress"],["Work completed",data.counts.workCompleted,"/work?status=Completed"],
  ] as const
  return <BdPage title="Business Development" subtitle={`Live pipeline and financial balances · ${data.today}`}>
    <div className="flex flex-wrap gap-2"><Link className={buttonClass} href="/companies">Companies</Link><Link className={buttonClass} href="/enquiries">Enquiries</Link><Link className={buttonClass} href="/quotations">Quotations</Link><Link className={buttonClass} href="/work">Work</Link><Link className={buttonClass} href="/invoices">Invoices</Link></div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{metrics.map(([label,value,href])=><Link href={href} key={label}><Card className="h-full transition-colors hover:bg-muted/40"><CardContent className="p-4"><div className="text-sm text-muted-foreground">{label}</div><div className="mt-2 text-2xl font-semibold">{value}</div></CardContent></Card></Link>)}</div>
    <div className="grid gap-4 lg:grid-cols-2">
      <BdCard title="Finance by currency">
        {!data.financial.length?<p className="text-sm text-muted-foreground">No invoices or quotations yet.</p>:<div className="grid gap-3 sm:grid-cols-2">{data.financial.map((x)=><div className="rounded-lg border p-4" key={x.currency}><h2 className="font-semibold">{x.currency}</h2><dl className="mt-3 grid gap-2 text-sm"><div className="flex justify-between"><dt>Invoiced</dt><dd>{formatMinorAmount(x.invoicedMinor,x.currency)}</dd></div><div className="flex justify-between"><dt>Collected today</dt><dd>{formatMinorAmount(x.collectedMinor,x.currency)}</dd></div><div className="flex justify-between font-semibold"><dt>Outstanding</dt><dd>{formatMinorAmount(x.outstandingMinor,x.currency)}</dd></div></dl></div>)}</div>}
      </BdCard>
      <BdCard title="Settings rows"><p className="text-sm text-muted-foreground">Manage lead sources and service types as database settings.</p><BdLink href="/business-development/settings">Open BD settings</BdLink></BdCard>
    </div>
  </BdPage>
}
