import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdError, BdLink, BdPage, buttonClass, inputClass, labelClass, tableClass } from "@/components/business-development/shared"
import { FOLLOW_UP_OUTCOMES } from "@/lib/business-development/rules"
import { enquiryDetail } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { addFollowUpAction, createQuotationAction, reopenEnquiryAction } from "../../business-development/actions"

type Props={params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}
const dateInKochi=()=>new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})
export const metadata={title:"Business Development · Enquiry"}

export default function EnquiryPage({params,searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content params={params} searchParams={searchParams}/></Suspense>
}

async function Content({params,searchParams}:Props){
  const [{id},sp,user]=await Promise.all([params,searchParams,requirePage("bd:view")]), detail=await enquiryDetail(id)
  if(!detail) notFound()
  const settings=await getSettings()
  const closed=["Closed - No Response","Not Interested"].includes(detail.enquiry.status)
  const today=dateInKochi()
  return <BdPage title={detail.company.name} subtitle={`Enquiry · ${detail.enquiry.enquiryDate} · ${detail.enquiry.status}`}>
    <BdError message={typeof sp.error==="string"?sp.error:undefined}/>
    <div className="flex flex-wrap gap-3"><BdLink href="/enquiries">← Enquiries</BdLink><BdLink href={`/companies/${detail.company.id}`}>Company profile</BdLink><BdLink href="/quotations">Quotations</BdLink></div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="grid content-start gap-4">
        <BdCard title="Enquiry details"><dl className="grid gap-3 sm:grid-cols-2 text-sm"><div><dt className="text-muted-foreground">Description</dt><dd>{detail.enquiry.description}</dd></div><div><dt className="text-muted-foreground">Contact</dt><dd>{detail.enquiry.contact??detail.company.contact??"—"}</dd></div><div><dt className="text-muted-foreground">Phone / email</dt><dd>{detail.enquiry.phone??detail.company.phone??"—"}<br/>{detail.enquiry.email??detail.company.email??""}</dd></div><div><dt className="text-muted-foreground">Priority</dt><dd className="capitalize">{detail.enquiry.priority}</dd></div><div><dt className="text-muted-foreground">Notes</dt><dd>{detail.enquiry.notes??"—"}</dd></div></dl></BdCard>
        <BdCard title="Follow-up timeline"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Attempt</th><th>Scheduled</th><th>Actual</th><th>Outcome</th><th>Next action / notes</th></tr></thead><tbody>{detail.followUps.map((f)=><tr key={f.id}><td>{f.attemptNumber}</td><td>{f.scheduledDate??"—"}</td><td>{f.actualDate}</td><td>{f.outcome}</td><td>{f.nextAction??f.notes??"—"}</td></tr>)}{!detail.followUps.length&&<tr><td colSpan={5} className="py-5 text-center text-muted-foreground">No attempts recorded.</td></tr>}</tbody></table></div>
          <h3 className="mt-5 font-medium">Scheduled next actions</h3><div className="mt-2 grid gap-3">{detail.tasks.filter((t)=>t.status==="Pending").map((task)=><div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3" key={task.id}><div><strong>{task.scheduledDate}</strong><div className="text-sm text-muted-foreground">{task.nextAction}</div></div>{can(user.role,"bd:assigned:write")&&<form action={addFollowUpAction} className="flex flex-wrap gap-2"><input type="hidden" name="enquiryId" value={id}/><input type="hidden" name="taskId" value={task.id}/><input type="hidden" name="actualDate" value={today}/><select className={`${inputClass} w-44`} name="outcome" required>{FOLLOW_UP_OUTCOMES.map((o)=><option key={o}>{o}</option>)}</select><button className={buttonClass}>Complete follow-up</button></form>}</div>)}{!detail.tasks.some((t)=>t.status==="Pending")&&<p className="text-sm text-muted-foreground">No pending follow-ups.</p>}</div>
        </BdCard>
        <BdCard title="Quotations and work"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Quote</th><th>Date</th><th>Amount</th><th>Status</th><th>Work</th></tr></thead><tbody>{detail.quotes.map((q)=><tr key={q.id}><td><Link href="/quotations" className="text-primary hover:underline">{q.quoteNumber}</Link></td><td>{q.quoteDate}</td><td>{new Intl.NumberFormat("en-IN",{style:"currency",currency:q.currency}).format(q.amountMinor/100)}</td><td>{q.status}</td><td>{detail.work.find((w)=>w.quotationId===q.id)?.orderNumber??"—"}</td></tr>)}{!detail.quotes.length&&<tr><td colSpan={5} className="py-5 text-center text-muted-foreground">No quotations yet.</td></tr>}</tbody></table></div></BdCard>
      </div>
      <div className="grid content-start gap-4">
        {can(user.role,"bd:assigned:write")&&!closed&&<BdCard title="Record follow-up"><form action={addFollowUpAction} className="grid gap-3"><input type="hidden" name="enquiryId" value={id}/><label className={labelClass}>Actual date<input className={inputClass} type="date" name="actualDate" required defaultValue={today}/></label><label className={labelClass}>Outcome<select className={inputClass} name="outcome">{FOLLOW_UP_OUTCOMES.map((o)=><option key={o}>{o}</option>)}</select></label><label className={labelClass}>Next action<input className={inputClass} name="nextAction" maxLength={500}/></label><label className={labelClass}>Schedule next action<input className={inputClass} type="date" name="scheduledDate"/></label><label className={labelClass}>Notes<textarea className={`${inputClass} min-h-20 py-2`} name="notes"/></label><button className={buttonClass}>Save follow-up</button></form></BdCard>}
        {can(user.role,"bd:manage")&&!closed&&<BdCard title="Create quotation"><form action={createQuotationAction} className="grid gap-3"><input type="hidden" name="enquiryId" value={id}/><label className={labelClass}>Quote date<input className={inputClass} type="date" name="quoteDate" required defaultValue={today}/></label><label className={labelClass}>Valid until<input className={inputClass} type="date" name="validUntil"/></label><label className={labelClass}>Service<select className={inputClass} name="serviceTypeId"><option value="">Use enquiry service</option>{detail.services.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label className={labelClass}>Description<textarea className={`${inputClass} min-h-16 py-2`} name="description" defaultValue={detail.enquiry.description??""}/></label><label className={labelClass}>Amount<input className={inputClass} name="amount" inputMode="decimal" placeholder="0.00" required/></label><label className={labelClass}>Currency<select className={inputClass} name="currency" defaultValue={settings.baseCurrency}>{settings.currencies.map((c)=><option key={c}>{c}</option>)}</select></label><button className={buttonClass}>Save draft quotation</button></form></BdCard>}
        {closed&&can(user.role,"bd:reopen")&&<BdCard title="Reopen enquiry"><form action={reopenEnquiryAction} className="grid gap-3"><input type="hidden" name="enquiryId" value={id}/><label className={labelClass}>Reason<textarea className={`${inputClass} min-h-20 py-2`} name="reason" required/></label><button className={buttonClass}>Reopen with audit</button></form></BdCard>}
      </div>
    </div>
  </BdPage>
}
