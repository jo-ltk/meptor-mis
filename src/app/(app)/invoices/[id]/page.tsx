import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdError, BdLink, BdPage, BdSaved, buttonClass, money, str, tableClass } from "@/components/business-development/shared"
import { invoiceDetail } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"

type Props={params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Invoice"}
export default function InvoicePage({params,searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content params={params} searchParams={searchParams}/></Suspense>
}

async function Content({params,searchParams}:Props){
  const [{id},sp,user]=await Promise.all([params,searchParams,requirePage("bd:view")])
  if(!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d=await invoiceDetail(id)
  if(!d) notFound()
  const i=d.invoice
  return <BdPage title={`Invoice ${i.invoiceNumber}`} subtitle={`${d.company.name} · ${d.status}`}>
    <BdSaved saved={sp.saved}/>
    <BdError message={str(sp.error)||undefined}/>
    <div className="flex flex-wrap gap-3"><BdLink href="/invoices">← Invoices</BdLink><BdLink href={`/work/${d.work.id}`}>Work order {d.work.orderNumber}</BdLink><BdLink href={`/companies/${d.company.id}/balance`}>Company balance</BdLink>{can(user.role,"bd:finance")&&d.outstandingMinor>0&&<Link className={buttonClass} href={`/payments/new?company=${d.company.id}&invoice=${i.id}`}>Record payment</Link>}</div>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <BdCard title="Balance"><dl className="grid gap-2 text-sm"><div className="flex justify-between"><dt>Invoice date</dt><dd>{i.invoiceDate}</dd></div><div className="flex justify-between"><dt>Due date</dt><dd>{i.dueDate??"—"}</dd></div><div className="flex justify-between"><dt>Invoiced</dt><dd>{money(i.amountMinor,i.currency)}</dd></div><div className="flex justify-between"><dt>Paid (net of reversals)</dt><dd>{money(d.allocatedMinor,i.currency)}</dd></div><div className="flex justify-between border-t pt-2 font-semibold"><dt>Outstanding</dt><dd data-testid="invoice-outstanding">{money(d.outstandingMinor,i.currency)}</dd></div><div className="flex justify-between"><dt>Status</dt><dd>{d.status}</dd></div></dl><p className="mt-3 text-xs text-muted-foreground">Issued invoices are immutable. Payment corrections are recorded as reversals, never as edits or deletions.</p></BdCard>
      <BdCard title="Payment history"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Recorded</th><th>Payment date</th><th>Reference</th><th>Entry</th><th className="text-right">Amount</th></tr></thead><tbody>{d.allocations.map(({allocation:a,payment:p})=><tr key={a.id}><td className="whitespace-nowrap">{a.createdAt.toISOString().replace("T"," ").slice(0,16)} UTC</td><td>{p.paymentDate}</td><td>{p.reference??"—"}</td><td>{a.reversesAllocationId?"Reversal":"Allocation"}</td><td className={`text-right ${a.reversesAllocationId?"text-destructive":""}`}>{a.reversesAllocationId?"− ":""}{money(a.amountMinor,i.currency)}</td></tr>)}{!d.allocations.length&&<tr><td colSpan={5} className="py-5 text-center text-muted-foreground">No payments allocated yet.</td></tr>}</tbody></table></div></BdCard>
    </div>
  </BdPage>
}
