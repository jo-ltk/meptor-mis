import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdCursorPager, BdError, BdLink, BdPage, BdSaved, ChangeList, buttonClass, inputClass, labelClass, str, tableClass } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { assignableEmployees, bdLookups, companyDetail, companyHistory } from "@/lib/business-development/service"
import { createEnquiryAction, updateCompanyAction } from "../../business-development/actions"

type Props={params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Company"}
export default function CompanyPage({params,searchParams}:Props){
  return <Suspense fallback={<PageSkeleton variant="detail" />}><Content params={params} searchParams={searchParams}/></Suspense>
}

async function Content({params,searchParams}:Props){
  const [{id},sp,user]=await Promise.all([params,searchParams,requireAreaPage("bd-companies","bd:view")])
  if(!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const detail=await companyDetail(id)
  if(!detail) notFound()
  const [{services,sources},employees,history]=await Promise.all([bdLookups(),assignableEmployees(),companyHistory(id,str(sp.hcursor)||undefined)])
  const manageable=can(user.role,"bd:manage"), c=detail.company
  return <BdPage title={c.name} subtitle={`${c.industry??"Company"} · created ${c.createdAt.toISOString().slice(0,10)}`}>
    <BdError message={str(sp.error)||undefined}/>
    <BdSaved saved={sp.saved}/>
    {str(sp.duplicateOf)&&<div className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">Possible duplicate based on name or contact information. <Link className="underline" href={`/dashboard/companies/${str(sp.duplicateOf)}`}>Review matching record</Link></div>}
    <div className="flex flex-wrap gap-3"><BdLink href="/dashboard/companies">← Companies</BdLink><BdLink href={`/dashboard/companies/${id}/balance`}>Company balance</BdLink>{can(user.role,"bd:finance")&&<BdLink href={`/dashboard/payments/new?company=${id}`}>Record payment</BdLink>}</div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <div className="grid content-start gap-4">
        <BdCard title="Company details"><dl className="grid gap-3 text-sm sm:grid-cols-2">{([["Contact",c.contact],["Phone",c.phone],["Email",c.email],["Industry",c.industry],["Address",c.address],["Notes",c.notes]] as const).map(([k,v])=><div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="whitespace-pre-wrap">{v??"—"}</dd></div>)}</dl></BdCard>
        <BdCard title="Enquiries">
          <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Date</th><th>Service</th><th>Status</th><th>Assignee</th></tr></thead><tbody>{detail.enquiries.map((e)=><tr key={e.id}><td><Link className="text-primary hover:underline" href={`/dashboard/enquiries/${e.id}`}>{e.enquiryDate}</Link></td><td>{services.find((x)=>x.id===e.serviceTypeId)?.name??"—"}</td><td>{e.status}</td><td>{employees.find((x)=>x.id===e.assigneeId)?.name??(e.assigneeId?"Inactive user":"Unassigned")}</td></tr>)}{!detail.enquiries.length&&<tr><td colSpan={4} className="py-6 text-center text-muted-foreground">No enquiries yet.</td></tr>}</tbody></table></div>
        </BdCard>
        <BdCard title="Change history"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>When</th><th>By</th><th>Changes</th></tr></thead><tbody>{history.rows.map(({h,actor})=><tr key={h.id}><td className="whitespace-nowrap">{h.changedAt.toISOString().replace("T"," ").slice(0,16)} UTC</td><td>{actor??"—"}</td><td><ChangeList changes={h.changes}/></td></tr>)}{!history.rows.length&&<tr><td colSpan={3} className="py-5 text-center text-muted-foreground">No edits since creation.</td></tr>}</tbody></table></div><BdCursorPager shown={history.rows.length} prevCursor={history.prevCursor} nextCursor={history.nextCursor} params={sp} path={`/dashboard/companies/${id}`} cursorParam="hcursor"/></BdCard>
      </div>
      <div className="grid content-start gap-4">
        {manageable&&<BdCard title="Create enquiry"><form action={createEnquiryAction} className="grid gap-3">
          <input type="hidden" name="companyId" value={id}/>
          <label className={labelClass}>Enquiry date<input className={inputClass} type="date" name="enquiryDate" required defaultValue={new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})}/></label>
          <label className={labelClass}>Contact<input className={inputClass} name="contact" defaultValue={c.contact??""}/></label>
          <label className={labelClass}>Phone<input className={inputClass} type="tel" name="phone" defaultValue={c.phone??""}/></label>
          <label className={labelClass}>Email<input className={inputClass} type="email" name="email" defaultValue={c.email??""}/></label>
          <label className={labelClass}>Lead source<select className={inputClass} name="leadSourceId" defaultValue=""><option value="">Choose source</option>{sources.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className={labelClass}>Service type<select className={inputClass} name="serviceTypeId" defaultValue=""><option value="">Choose service</option>{services.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className={labelClass}>Description<textarea className={`${inputClass} min-h-20 py-2`} name="description" required maxLength={4000}/></label>
          <label className={labelClass}>Assign to employee<select className={inputClass} name="assigneeId" defaultValue=""><option value="">Unassigned</option>{employees.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className={labelClass}>Priority<select className={inputClass} name="priority"><option>normal</option><option>high</option><option>low</option></select></label>
          <label className={labelClass}>Notes<textarea className={`${inputClass} min-h-16 py-2`} name="notes" maxLength={4000}/></label>
          <SubmitButton className={buttonClass}>Create enquiry</SubmitButton>
        </form></BdCard>}
        {manageable&&<BdCard title="Edit company"><details><summary className="cursor-pointer text-sm font-medium text-primary">Edit company information</summary><form action={updateCompanyAction} className="mt-3 grid gap-3">
          <input type="hidden" name="companyId" value={id}/>
          <label className={labelClass}>Company name<input name="name" className={inputClass} required maxLength={180} defaultValue={c.name}/></label>
          <label className={labelClass}>Industry<input name="industry" className={inputClass} maxLength={120} defaultValue={c.industry??""}/></label>
          <label className={labelClass}>Contact person<input name="contact" className={inputClass} maxLength={180} defaultValue={c.contact??""}/></label>
          <label className={labelClass}>Phone<input name="phone" type="tel" className={inputClass} maxLength={80} defaultValue={c.phone??""}/></label>
          <label className={labelClass}>Email<input type="email" name="email" className={inputClass} maxLength={180} defaultValue={c.email??""}/></label>
          <label className={labelClass}>Address<input name="address" className={inputClass} maxLength={600} defaultValue={c.address??""}/></label>
          <label className={labelClass}>Notes<textarea name="notes" className={`${inputClass} min-h-20 py-2`} maxLength={4000} defaultValue={c.notes??""}/></label>
          <SubmitButton className={buttonClass}>Save company</SubmitButton>
        </form></details></BdCard>}
      </div>
    </div>
  </BdPage>
}
