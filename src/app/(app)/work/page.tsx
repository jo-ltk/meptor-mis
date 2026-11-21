import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdPage, BdPager, buttonClass, inputClass, money, str, tableClass } from "@/components/business-development/shared"
import { WORK_STATUSES } from "@/lib/business-development/rules"
import { workPage } from "@/lib/business-development/service"
import { requirePage } from "@/lib/session"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Work orders"}
export default function WorkPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const [sp]=await Promise.all([searchParams,requirePage("bd:view")])
  const status=(WORK_STATUSES as readonly string[]).includes(str(sp.status))?str(sp.status):""
  const result=await workPage({status:status||undefined,page:Number(str(sp.page))||1})
  return <BdPage title="Work orders" subtitle="Work confirmed from accepted quotations">
    <BdCard title="Work register">
      <form className="mb-4 flex flex-wrap gap-2" method="get"><select className={`${inputClass} max-w-xs`} name="status" aria-label="Status" defaultValue={status}><option value="">All statuses</option>{WORK_STATUSES.map((x)=><option key={x}>{x}</option>)}</select><button className={buttonClass}>Filter</button></form>
      <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Order</th><th>Company</th><th>Assignee</th><th>Start</th><th>Expected end</th><th>Amount</th><th>Status</th></tr></thead><tbody>{result.rows.map(({work,company,assignee})=><tr key={work.id}><td><Link className="text-primary hover:underline" href={`/work/${work.id}`}>{work.orderNumber}</Link></td><td><Link className="text-primary hover:underline" href={`/companies/${company.id}`}>{company.name}</Link></td><td>{assignee??"Unassigned"}</td><td>{work.startDate??"—"}</td><td>{work.expectedEndDate??"—"}</td><td>{money(work.agreedAmountMinor,work.currency)}</td><td>{work.status}</td></tr>)}{!result.rows.length&&<tr><td colSpan={7} className="py-8 text-center text-muted-foreground">{status?"No work orders with this status.":"Accepted quotations create work orders automatically."}</td></tr>}</tbody></table></div>
      <BdPager {...result} params={sp} path="/work"/>
    </BdCard>
  </BdPage>
}
