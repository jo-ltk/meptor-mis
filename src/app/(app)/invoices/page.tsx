import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdError, BdPage, BdPager, BdSaved, buttonClass, inputClass, money, str, tableClass } from "@/components/business-development/shared"
import { invoicePage } from "@/lib/business-development/service"
import { requirePage } from "@/lib/session"
import { can } from "@/lib/permissions"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Invoices"}
export default function InvoicesPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

const STATUSES=["Unpaid","Outstanding","Overdue","Partially paid","Paid"]

async function Content({searchParams}:Props){
  const [sp,user]=await Promise.all([searchParams,requirePage("bd:view")])
  const status=STATUSES.includes(str(sp.status))?str(sp.status):""
  const result=await invoicePage({status:status||undefined,page:Number(str(sp.page))||1})
  return <BdPage title="Invoices" subtitle="Balances are calculated from payment allocations">
    <BdError message={str(sp.error)||undefined}/>
    <BdSaved saved={sp.saved}/>
    <div className="flex flex-wrap gap-3">{can(user.role,"bd:finance")&&<Link className={buttonClass} href="/payments/new">Record payment</Link>}{user.role!=="employee"&&<Link className="self-center text-primary hover:underline" href="/payments">Payments register</Link>}<Link className="self-center text-primary hover:underline" href="/work">Work orders</Link></div>
    <BdCard title="Invoice register">
      <form className="mb-4 flex flex-wrap gap-2" method="get"><select className={`${inputClass} max-w-xs`} name="status" aria-label="Status" defaultValue={status}><option value="">All invoices</option>{STATUSES.map((x)=><option key={x}>{x}</option>)}</select><button className={buttonClass}>Filter</button></form>
      <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Invoice</th><th>Company</th><th>Invoice date</th><th>Due</th><th>Total</th><th>Allocated</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{result.rows.map((x)=><tr key={x.invoice.id}><td><Link className="text-primary hover:underline" href={`/invoices/${x.invoice.id}`}>{x.invoice.invoiceNumber}</Link></td><td><Link className="text-primary hover:underline" href={`/companies/${x.company.id}`}>{x.company.name}</Link></td><td>{x.invoice.invoiceDate}</td><td>{x.invoice.dueDate??"—"}</td><td>{money(x.invoice.amountMinor,x.invoice.currency)}</td><td>{money(x.allocatedMinor,x.invoice.currency)}</td><td className="font-semibold">{money(x.outstandingMinor,x.invoice.currency)}</td><td className={x.status==="Overdue"?"font-medium text-destructive":""}>{x.status}</td></tr>)}{!result.rows.length&&<tr><td colSpan={8} className="py-8 text-center text-muted-foreground">{status?"No invoices with this status.":"No invoices yet."}</td></tr>}</tbody></table></div>
      <BdPager {...result} params={sp} path="/invoices"/>
    </BdCard>
  </BdPage>
}
