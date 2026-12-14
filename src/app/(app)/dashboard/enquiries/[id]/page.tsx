import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdCursorPager, BdError, BdLink, BdPage, BdSaved, ChangeList, buttonClass, inputClass, labelClass, money, str, tableClass } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { QuotationItemsEditor } from "@/components/business-development/quotation-items"
import { FOLLOW_UP_OUTCOMES } from "@/lib/business-development/rules"
import { assignableEmployees, enquiryDetail, enquiryHistory } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { addFollowUpAction, createQuotationAction, reopenEnquiryAction, updateEnquiryAction } from "../../business-development/actions"

type Props={params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}
const dateInKochi=()=>new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})
export const metadata={title:"Business Development · Enquiry"}

export default function EnquiryPage({params,searchParams}:Props){
  return <Suspense fallback={<PageSkeleton variant="detail" />}><Content params={params} searchParams={searchParams}/></Suspense>
}

async function Content({params,searchParams}:Props){
  const [{id},sp,user]=await Promise.all([params,searchParams,requireAreaPage("bd-enquiries","bd:view")])
  if(!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const detail=await enquiryDetail(id)
  if(!detail) notFound()
  const [settings, employees, history] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, () =>
    Promise.all([getSettings(), assignableEmployees(), enquiryHistory(id,str(sp.hcursor)||undefined)]),
  )
  const e=detail.enquiry
  const closed=["Closed - No Response","Not Interested"].includes(e.status)
  const today=dateInKochi()
  const staff=can(user.role,"bd:manage"), writer=can(user.role,"bd:assigned:write")
  return <BdPage title={detail.company.name} subtitle={`Enquiry · ${e.enquiryDate} · ${e.status}`}>
    <BdError message={str(sp.error)||undefined}/>
    <BdSaved saved={sp.saved}/>
    <div className="flex flex-wrap gap-3"><BdLink href="/dashboard/enquiries">← Enquiries</BdLink><BdLink href={`/dashboard/companies/${detail.company.id}`}>Company profile</BdLink><BdLink href="/dashboard/quotations">Quotations</BdLink></div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="grid content-start gap-4">
        <BdCard title="Enquiry details"><dl className="grid gap-3 sm:grid-cols-2 text-sm"><div><dt className="text-muted-foreground">Description</dt><dd className="whitespace-pre-wrap">{e.description}</dd></div><div><dt className="text-muted-foreground">Contact</dt><dd>{e.contact??detail.company.contact??"—"}</dd></div><div><dt className="text-muted-foreground">Phone / email</dt><dd>{e.phone??detail.company.phone??"—"}<br/>{e.email??detail.company.email??""}</dd></div><div><dt className="text-muted-foreground">Priority</dt><dd className="capitalize">{e.priority}</dd></div><div><dt className="text-muted-foreground">Assignee</dt><dd>{employees.find((x)=>x.id===e.assigneeId)?.name??(e.assigneeId?"Inactive user":"Unassigned")}</dd></div><div><dt className="text-muted-foreground">Source / service</dt><dd>{detail.sources.find((x)=>x.id===e.leadSourceId)?.name??"—"} / {detail.services.find((x)=>x.id===e.serviceTypeId)?.name??"—"}</dd></div><div className="sm:col-span-2"><dt className="text-muted-foreground">Notes</dt><dd className="whitespace-pre-wrap">{e.notes??"—"}</dd></div></dl></BdCard>
        <BdCard title="Follow-up timeline"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Attempt</th><th>Scheduled</th><th>Actual</th><th>Outcome</th><th>Next action / notes</th></tr></thead><tbody>{detail.followUps.map((f)=><tr key={f.id}><td>{f.attemptNumber}</td><td>{f.scheduledDate??"—"}</td><td>{f.actualDate}</td><td>{f.outcome}</td><td>{[f.nextAction,f.notes].filter(Boolean).join(" · ")||"—"}</td></tr>)}{!detail.followUps.length&&<tr><td colSpan={5} className="py-5 text-center text-muted-foreground">No attempts recorded.</td></tr>}</tbody></table></div>
          <h3 className="mt-5 font-medium">Scheduled next actions</h3><div className="mt-2 grid gap-3">{detail.tasks.filter((t)=>t.status==="Pending").map((task)=><div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3" key={task.id}><div><strong className={task.scheduledDate<today?"text-destructive":""}>{task.scheduledDate}{task.scheduledDate<today?" · overdue":task.scheduledDate===today?" · due today":""}</strong><div className="text-sm text-muted-foreground">{task.nextAction}</div></div>{writer&&!closed&&<form action={addFollowUpAction} className="flex flex-wrap gap-2"><input type="hidden" name="enquiryId" value={id}/><input type="hidden" name="taskId" value={task.id}/><input type="hidden" name="actualDate" value={today}/><select className={`${inputClass} w-44`} name="outcome" aria-label="Task outcome" required>{FOLLOW_UP_OUTCOMES.map((o)=><option key={o}>{o}</option>)}</select><SubmitButton className={buttonClass}>Complete follow-up</SubmitButton></form>}</div>)}{!detail.tasks.some((t)=>t.status==="Pending")&&<p className="text-sm text-muted-foreground">No pending follow-ups.</p>}</div>
        </BdCard>
        <BdCard title="Quotations and work"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Quote</th><th>Date</th><th>Total</th><th>Status</th><th>Work</th></tr></thead><tbody>{detail.quotes.map((q)=>{const w=detail.work.find((x)=>x.quotationId===q.id);return <tr key={q.id}><td><Link href={`/dashboard/quotations/${q.id}`} className="text-primary hover:underline">{q.quoteNumber}</Link></td><td>{q.quoteDate}</td><td>{money(q.amountMinor,q.currency)}</td><td>{q.status}</td><td>{w?<Link className="text-primary hover:underline" href={`/dashboard/work/${w.id}`}>{w.orderNumber}</Link>:"—"}</td></tr>})}{!detail.quotes.length&&<tr><td colSpan={5} className="py-5 text-center text-muted-foreground">No quotations yet.</td></tr>}</tbody></table></div></BdCard>
        <BdCard title="Change history"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>When</th><th>By</th><th>Changes</th></tr></thead><tbody>{history.rows.map(({h,actor})=><tr key={h.id}><td className="whitespace-nowrap">{h.changedAt.toISOString().replace("T"," ").slice(0,16)} UTC</td><td>{actor??"—"}</td><td><ChangeList changes={h.changes}/></td></tr>)}{!history.rows.length&&<tr><td colSpan={3} className="py-5 text-center text-muted-foreground">No manual edits. Status changes from follow-ups and quotations appear in the timelines above.</td></tr>}</tbody></table></div><BdCursorPager shown={history.rows.length} prevCursor={history.prevCursor} nextCursor={history.nextCursor} params={sp} path={`/dashboard/enquiries/${id}`} cursorParam="hcursor"/></BdCard>
      </div>
      <div className="grid content-start gap-4">
        {writer&&!closed&&<BdCard title="Record follow-up"><form action={addFollowUpAction} className="grid gap-3"><input type="hidden" name="enquiryId" value={id}/><label className={labelClass}>Actual date<input className={inputClass} type="date" name="actualDate" required defaultValue={today} max={today}/></label><label className={labelClass}>Outcome<select className={inputClass} name="outcome" aria-label="Outcome">{FOLLOW_UP_OUTCOMES.map((o)=><option key={o}>{o}</option>)}</select></label><label className={labelClass}>Next action<input className={inputClass} name="nextAction" maxLength={500}/></label><label className={labelClass}>Schedule next action<input className={inputClass} type="date" name="scheduledDate" min={today}/></label><label className={labelClass}>Notes<textarea className={`${inputClass} min-h-20 py-2`} name="notes" maxLength={4000}/></label><SubmitButton className={buttonClass}>Save follow-up</SubmitButton></form></BdCard>}
        {staff&&!closed&&<BdCard title="Create quotation"><form action={createQuotationAction} className="grid gap-3"><input type="hidden" name="enquiryId" value={id}/><label className={labelClass}>Quote date<input className={inputClass} type="date" name="quoteDate" required defaultValue={today}/></label><label className={labelClass}>Valid until<input className={inputClass} type="date" name="validUntil" min={today}/></label><label className={labelClass}>Service<select className={inputClass} name="serviceTypeId" defaultValue=""><option value="">Use enquiry service</option>{detail.services.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label className={labelClass}>Scope / terms<textarea className={`${inputClass} min-h-16 py-2`} name="description" maxLength={4000} defaultValue={e.description??""}/></label><QuotationItemsEditor currency={settings.baseCurrency} currencies={settings.currencies} defaultDescription={e.description??""}/><SubmitButton className={buttonClass}>Save draft quotation</SubmitButton></form></BdCard>}
        {writer&&(staff||e.assigneeId===user.id)&&<BdCard title="Edit enquiry"><details><summary className="cursor-pointer text-sm font-medium text-primary">{staff?"Edit, reassign or change status":"Update notes and priority"}</summary><form action={updateEnquiryAction} className="mt-3 grid gap-3">
          <input type="hidden" name="enquiryId" value={id}/>
          {staff&&<>
            <label className={labelClass}>Assign to employee<select className={inputClass} name="assigneeId" defaultValue={e.assigneeId??""}><option value="">Unassigned</option>{employees.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className={labelClass}>Contact<input className={inputClass} name="contact" defaultValue={e.contact??""} maxLength={180}/></label>
            <label className={labelClass}>Phone<input className={inputClass} type="tel" name="phone" defaultValue={e.phone??""} maxLength={80}/></label>
            <label className={labelClass}>Email<input className={inputClass} type="email" name="email" defaultValue={e.email??""} maxLength={180}/></label>
            <label className={labelClass}>Lead source<select className={inputClass} name="leadSourceId" defaultValue={e.leadSourceId?String(e.leadSourceId):""}><option value="">None</option>{detail.sources.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className={labelClass}>Service type<select className={inputClass} name="serviceTypeId" defaultValue={e.serviceTypeId?String(e.serviceTypeId):""}><option value="">None</option>{detail.services.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className={labelClass}>Description<textarea className={`${inputClass} min-h-16 py-2`} name="description" required maxLength={4000} defaultValue={e.description??""}/></label>
            {!["Quoted","Work Confirmed","Closed - No Response"].includes(e.status)&&<label className={labelClass}>Status<select className={inputClass} name="status" defaultValue={e.status}>{["New","Follow-up Required","Interested","Not Interested"].map((x)=><option key={x}>{x}</option>)}</select></label>}
            <label className={labelClass}>Reason (required for a manual status change)<input className={inputClass} name="reason" maxLength={500}/></label>
          </>}
          <label className={labelClass}>Priority<select className={inputClass} name="priority" defaultValue={e.priority}><option>normal</option><option>high</option><option>low</option></select></label>
          <label className={labelClass}>Notes<textarea className={`${inputClass} min-h-16 py-2`} name="notes" maxLength={4000} defaultValue={e.notes??""}/></label>
          <SubmitButton className={buttonClass}>Save enquiry</SubmitButton>
        </form></details></BdCard>}
        {closed&&can(user.role,"bd:reopen")&&<BdCard title="Reopen enquiry"><form action={reopenEnquiryAction} className="grid gap-3"><input type="hidden" name="enquiryId" value={id}/><label className={labelClass}>Reason<textarea className={`${inputClass} min-h-20 py-2`} name="reason" required/></label><SubmitButton className={buttonClass}>Reopen with audit</SubmitButton></form></BdCard>}
      </div>
    </div>
  </BdPage>
}
