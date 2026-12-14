import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdCursorPager, BdError, BdPage, BdSaved, buttonClass, inputClass, labelClass, money, str, tableClass } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { WORK_STATUSES } from "@/lib/business-development/rules"
import { assignableEmployees, workDetail, workHistory } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { addWorkNoteAction, createInvoiceAction, updateWorkAction, updateWorkOrderAction } from "../../business-development/actions"

type Props={params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Work order"}
export default function WorkDetailPage({params,searchParams}:Props){
  return <Suspense fallback={<PageSkeleton variant="detail" />}><Content params={params} searchParams={searchParams}/></Suspense>
}

async function Content({params,searchParams}:Props){
  const [{id},sp,user]=await Promise.all([params,searchParams,requireAreaPage("bd-work-orders","bd:view")])
  if(!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const item=await workDetail(id)
  if(!item)notFound()
  const [employees,history]=await Promise.all([assignableEmployees(),workHistory(id,str(sp.hcursor)||undefined)])
  const w=item.work, closed=["Completed","Cancelled"].includes(w.status)
  const canUpdate=can(user.role,"bd:assigned:write")&&!closed
  const canInvoice=can(user.role,"bd:finance")&&!["Not Started","Cancelled"].includes(w.status)
  const invoiced=item.invoices.reduce((s,i)=>s+i.amountMinor,0), remaining=w.agreedAmountMinor-invoiced
  const today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})
  return <BdPage title={w.orderNumber} subtitle={`${item.company.name} · ${w.status}`}>
    <BdError message={str(sp.error)||undefined}/>
    <BdSaved saved={sp.saved}/>
    <div className="flex flex-wrap gap-3"><Link className="text-primary hover:underline" href="/dashboard/work">← Work orders</Link><Link className="text-primary hover:underline" href={`/dashboard/enquiries/${w.enquiryId}`}>Enquiry timeline</Link><Link className="text-primary hover:underline" href={`/dashboard/quotations/${w.quotationId}`}>Quotation {item.quote.quoteNumber}</Link></div>
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="grid content-start gap-4">
        <BdCard title="Work details"><dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-muted-foreground">Company</dt><dd>{item.company.name}</dd></div><div><dt className="text-muted-foreground">Assignee</dt><dd>{employees.find((x)=>x.id===w.assigneeId)?.name??(w.assigneeId?"Inactive user":"Unassigned")}</dd></div><div><dt className="text-muted-foreground">Agreed amount</dt><dd>{money(w.agreedAmountMinor,w.currency)}</dd></div><div><dt className="text-muted-foreground">Invoiced / remaining</dt><dd>{money(invoiced,w.currency)} / {money(remaining,w.currency)}</dd></div><div><dt className="text-muted-foreground">Start</dt><dd>{w.startDate??"—"}</dd></div><div><dt className="text-muted-foreground">Expected end</dt><dd>{w.expectedEndDate??"—"}</dd></div><div><dt className="text-muted-foreground">Actual end</dt><dd>{w.actualEndDate??"—"}</dd></div><div className="sm:col-span-2"><dt className="text-muted-foreground">Description</dt><dd className="whitespace-pre-wrap">{w.description??"—"}</dd></div></dl>
          {canUpdate&&<form action={updateWorkAction} className="mt-5 grid gap-3 sm:grid-cols-2"><input type="hidden" name="workOrderId" value={id}/><label className={labelClass}>Set status<select className={inputClass} name="status" defaultValue={w.status}>{WORK_STATUSES.map((x)=><option key={x}>{x}</option>)}</select></label><label className={labelClass}>Actual end date (when completing)<input className={inputClass} type="date" name="actualEndDate" max={today}/></label><label className={`${labelClass} sm:col-span-2`}>Note (optional)<input className={inputClass} name="note" maxLength={2000}/></label><SubmitButton className={`${buttonClass} sm:col-span-2`} confirm="Save work status change?">Save status</SubmitButton></form>}
        </BdCard>
        <BdCard title="Progress and history">
          {canUpdate&&<form action={addWorkNoteAction} className="mb-4 flex flex-wrap items-end gap-2"><input type="hidden" name="workOrderId" value={id}/><label className={`${labelClass} min-w-60 flex-1`}>Progress note<input className={inputClass} name="note" required maxLength={2000}/></label><SubmitButton className={buttonClass}>Add note</SubmitButton></form>}
          <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>When</th><th>Status</th><th>By</th><th>Note</th></tr></thead><tbody>{history.rows.map(({h,actor})=><tr key={h.id}><td className="whitespace-nowrap">{h.changedAt.toISOString().replace("T"," ").slice(0,16)} UTC</td><td>{h.fromStatus&&h.fromStatus!==h.toStatus?`${h.fromStatus} → `:""}{h.toStatus}</td><td>{actor??"—"}</td><td>{h.note??"—"}</td></tr>)}</tbody></table></div><BdCursorPager shown={history.rows.length} prevCursor={history.prevCursor} nextCursor={history.nextCursor} params={sp} path={`/dashboard/work/${id}`} cursorParam="hcursor"/>
        </BdCard>
        {can(user.role,"bd:manage")&&<BdCard title="Edit work order"><details><summary className="cursor-pointer text-sm font-medium text-primary">Assignment and schedule</summary><form action={updateWorkOrderAction} className="mt-3 grid gap-3 sm:grid-cols-2"><input type="hidden" name="workOrderId" value={id}/><label className={`${labelClass} sm:col-span-2`}>Assign to employee<select className={inputClass} name="assigneeId" defaultValue={w.assigneeId??""}><option value="">Unassigned</option>{employees.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label className={labelClass}>Start date<input className={inputClass} type="date" name="startDate" defaultValue={w.startDate??""}/></label><label className={labelClass}>Expected end<input className={inputClass} type="date" name="expectedEndDate" defaultValue={w.expectedEndDate??""}/></label><label className={`${labelClass} sm:col-span-2`}>Description<textarea className={`${inputClass} min-h-16 py-2`} name="description" maxLength={4000} defaultValue={w.description??""}/></label><SubmitButton className={`${buttonClass} sm:col-span-2`}>Save work order</SubmitButton></form></details></BdCard>}
      </div>
      <BdCard title="Invoices"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Amount</th></tr></thead><tbody>{item.invoices.map((i)=><tr key={i.id}><td><Link className="text-primary hover:underline" href={`/dashboard/invoices/${i.id}`}>{i.invoiceNumber}</Link></td><td>{i.invoiceDate}</td><td>{i.dueDate??"—"}</td><td>{money(i.amountMinor,i.currency)}</td></tr>)}{!item.invoices.length&&<tr><td colSpan={4} className="py-5 text-center text-muted-foreground">No invoices yet.</td></tr>}</tbody></table></div>
        {canInvoice&&remaining>0&&<form action={createInvoiceAction} className="mt-5 grid gap-3 sm:grid-cols-2"><input type="hidden" name="workOrderId" value={id}/><label className={labelClass}>Invoice number<input className={inputClass} name="invoiceNumber" required maxLength={80}/></label><label className={labelClass}>Invoice date<input className={inputClass} type="date" name="invoiceDate" required defaultValue={today}/></label><label className={labelClass}>Due date<input className={inputClass} type="date" name="dueDate"/></label><label className={labelClass}>Amount (blank invoices the remaining {money(remaining,w.currency)})<input className={inputClass} name="amount" inputMode="decimal" placeholder="Remaining amount"/></label><SubmitButton className={`${buttonClass} sm:col-span-2`} confirm="Issue this invoice? It can be corrected until a payment is allocated, and never deleted.">Issue invoice</SubmitButton></form>}
        {canInvoice&&remaining<=0&&<p className="mt-4 text-sm text-muted-foreground">The full agreed amount has been invoiced.</p>}
      </BdCard>
    </div>
  </BdPage>
}
