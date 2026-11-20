import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdPage, tableClass } from "@/components/business-development/shared"
import { listWork } from "@/lib/business-development/service"

export const metadata={title:"Business Development · Work orders"}
export default function WorkPage(){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content /></Suspense>
}

async function Content(){
  const rows=await listWork()
  return <BdPage title="Work orders" subtitle="Work confirmed from accepted quotations">
    <BdCard title="Work register"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Order</th><th>Company</th><th>Start</th><th>Expected end</th><th>Amount</th><th>Status</th></tr></thead><tbody>{rows.map(({work,company})=><tr key={work.id}><td><Link className="text-primary hover:underline" href={`/work/${work.id}`}>{work.orderNumber}</Link></td><td><Link className="text-primary hover:underline" href={`/companies/${company.id}`}>{company.name}</Link></td><td>{work.startDate??"—"}</td><td>{work.expectedEndDate??"—"}</td><td>{new Intl.NumberFormat("en-IN",{style:"currency",currency:work.currency}).format(work.agreedAmountMinor/100)}</td><td>{work.status}</td></tr>)}{!rows.length&&<tr><td colSpan={6} className="py-8 text-center text-muted-foreground">Accepted quotations create work orders automatically.</td></tr>}</tbody></table></div></BdCard>
  </BdPage>
}
