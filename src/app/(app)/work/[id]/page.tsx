import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdError, BdPage, buttonClass, inputClass, labelClass, tableClass } from "@/components/business-development/shared"
import { ConfirmSubmit } from "@/components/business-development/confirm-submit"
import { WORK_STATUSES } from "@/lib/business-development/rules"
import { workDetail } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { createInvoiceAction, updateWorkAction } from "../../business-development/actions"

type Props={params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Work order"}
export default function WorkDetailPage({params,searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content params={params} searchParams={searchParams}/></Suspense>
}

async function Content({params,searchParams}:Props){
  const [{id},sp,user]=await Promise.all([params,searchParams,requirePage("bd:view")]),item=await workDetail(id)
  if(!item)notFound()
  const canUpdate=can(user.role,"bd:assigned:write")&&!['Completed','Cancelled'].includes(item.work.status)
  const canInvoice=can(user.role,"bd:finance")&&!['Not Started','Cancelled'].includes(item.work.status)
  return <BdPage title={item.work.orderNumber} subtitle={`${item.company.name} · ${item.work.status}`}>
    <BdError message={typeof sp.error==="string"?sp.error:undefined}/>
    <div className="flex gap-3"><Link className="text-primary hover:underline" href="/work">← Work orders</Link><Link className="text-primary hover:underline" href={`/enquiries/${item.work.enquiryId}`}>Enquiry timeline</Link></div>
    <div className="grid gap-4 xl:grid-cols-2">
      <BdCard title="Work details"><dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-muted-foreground">Company</dt><dd>{item.company.name}</dd></div><div><dt className="text-muted-foreground">Accepted quotation</dt><dd>{item.quote.quoteNumber}</dd></div><div><dt className="text-muted-foreground">Agreed amount</dt><dd>{new Intl.NumberFormat("en-IN",{style:"currency",currency:item.work.currency}).format(item.work.agreedAmountMinor/100)}</dd></div><div><dt className="text-muted-foreground">Start</dt><dd>{item.work.startDate??"—"}</dd></div><div><dt className="text-muted-foreground">Expected end</dt><dd>{item.work.expectedEndDate??"—"}</dd></div><div><dt className="text-muted-foreground">Actual end</dt><dd>{item.work.actualEndDate??"—"}</dd></div><div className="sm:col-span-2"><dt className="text-muted-foreground">Description</dt><dd>{item.work.description??"—"}</dd></div></dl>
        {canUpdate&&<form action={updateWorkAction} className="mt-5 flex flex-wrap items-end gap-3"><input type="hidden" name="workOrderId" value={id}/><label className={labelClass}>Set status<select className={inputClass} name="status" defaultValue={item.work.status}>{WORK_STATUSES.map((x)=><option key={x}>{x}</option>)}</select></label><label className={labelClass}>Actual end date<input className={inputClass} type="date" name="actualEndDate"/></label><ConfirmSubmit className={buttonClass} message="Save work status change?">Save status</ConfirmSubmit></form>}
      </BdCard>
      <BdCard title="Invoices"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Amount</th></tr></thead><tbody>{item.invoices.map((i)=><tr key={i.id}><td><Link className="text-primary hover:underline" href="/invoices">{i.invoiceNumber}</Link></td><td>{i.invoiceDate}</td><td>{i.dueDate??"—"}</td><td>{new Intl.NumberFormat("en-IN",{style:"currency",currency:i.currency}).format(i.amountMinor/100)}</td></tr>)}{!item.invoices.length&&<tr><td colSpan={4} className="py-5 text-center text-muted-foreground">No invoices yet.</td></tr>}</tbody></table></div>
        {canInvoice&&<form action={createInvoiceAction} className="mt-5 grid gap-3 sm:grid-cols-2"><input type="hidden" name="workOrderId" value={id}/><label className={labelClass}>Invoice number<input className={inputClass} name="invoiceNumber" required maxLength={80}/></label><label className={labelClass}>Invoice date<input className={inputClass} type="date" name="invoiceDate" required defaultValue={new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})}/></label><label className={labelClass}>Due date<input className={inputClass} type="date" name="dueDate"/></label><label className={labelClass}>Amount (blank uses full agreement)<input className={inputClass} name="amount" inputMode="decimal" placeholder="Use agreed amount"/></label><button className={`${buttonClass} sm:col-span-2`}>Issue invoice</button></form>}
      </BdCard>
    </div>
  </BdPage>
}
