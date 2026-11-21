import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdPage, buttonClass, tableClass } from "@/components/business-development/shared"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { companyDetail, invoiceRegister, unallocatedPayments } from "@/lib/business-development/service"

type Props={params:Promise<{id:string}>}
export const metadata={title:"Business Development · Company balance"}
export default function CompanyBalancePage({params}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content params={params}/></Suspense>
}

async function Content({params}:Props){
  const {id}=await params,detail=await companyDetail(id)
  if(!detail)notFound()
  const [invoices,unapplied]=await Promise.all([invoiceRegister(id),unallocatedPayments()])
  const own=invoices.filter((x)=>x.invoice.companyId===id),ownUnapplied=unapplied.filter((x)=>x.payment.companyId===id)
  const currencies=[...new Set(own.map((x)=>x.invoice.currency))].sort()
  return <BdPage title={`${detail.company.name} balance`} subtitle="Invoice balances from allocated payments">
    <div className="flex gap-3"><Link className="text-primary hover:underline" href={`/companies/${id}`}>← Company</Link><Link className={buttonClass} href={`/payments/new?company=${id}`}>Record payment</Link></div>
    <div className="grid gap-4 lg:grid-cols-2">{currencies.map((currency)=>{const rows=own.filter((x)=>x.invoice.currency===currency);return <BdCard key={currency} title={currency}><dl className="grid gap-2 text-sm"><div className="flex justify-between"><dt>Invoiced</dt><dd>{formatMinorAmount(rows.reduce((sum,x)=>sum+x.invoice.amountMinor,0),currency)}</dd></div><div className="flex justify-between"><dt>Collected</dt><dd>{formatMinorAmount(rows.reduce((sum,x)=>sum+x.allocatedMinor,0),currency)}</dd></div><div className="flex justify-between font-semibold"><dt>Outstanding</dt><dd>{formatMinorAmount(rows.reduce((sum,x)=>sum+x.outstandingMinor,0),currency)}</dd></div></dl></BdCard>})}</div>
    <BdCard title="Invoice balances"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Currency</th><th>Invoiced</th><th>Allocated</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{own.map((x)=><tr key={x.invoice.id}><td>{x.invoice.invoiceNumber}</td><td>{x.invoice.invoiceDate}</td><td>{x.invoice.dueDate??"—"}</td><td>{x.invoice.currency}</td><td>{formatMinorAmount(x.invoice.amountMinor,x.invoice.currency)}</td><td>{formatMinorAmount(x.allocatedMinor,x.invoice.currency)}</td><td>{formatMinorAmount(x.outstandingMinor,x.invoice.currency)}</td><td>{x.status}</td></tr>)}{!own.length&&<tr><td colSpan={8} className="py-6 text-center text-muted-foreground">No invoices for this company.</td></tr>}</tbody></table></div></BdCard>
    {ownUnapplied.length>0&&<BdCard title="Unapplied payments"><ul className="grid gap-2 text-sm">{ownUnapplied.map((x)=><li key={x.payment.id}>{x.payment.paymentDate} · {x.payment.reference??"No reference"} · {formatMinorAmount(x.unallocatedMinor,x.payment.currency)}</li>)}</ul></BdCard>}
  </BdPage>
}
