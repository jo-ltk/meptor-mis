import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { asc } from "drizzle-orm"
import { BdCard, BdError, BdLink, BdPage, buttonClass, inputClass, labelClass, tableClass } from "@/components/business-development/shared"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { bdLookups, companyDetail } from "@/lib/business-development/service"
import { createEnquiryAction } from "../../business-development/actions"

type Props={params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Company"}
export default function CompanyPage({params,searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content params={params} searchParams={searchParams}/></Suspense>
}

async function Content({params,searchParams}:Props){
  const [{id},sp,user]=await Promise.all([params,searchParams,requirePage("bd:view")]), detail=await companyDetail(id)
  if(!detail) notFound()
  const [{services,sources},users]=await Promise.all([
    bdLookups(),
    withUserContext(user.id,(tx)=>tx.select({id:s.user.id,name:s.user.name,role:s.user.role,banned:s.user.banned}).from(s.user).orderBy(asc(s.user.name))),
  ])
  const manageable=can(user.role,"bd:manage")
  return <BdPage title={detail.company.name} subtitle={`${detail.company.industry??"Company"} · created ${detail.company.createdAt.toISOString().slice(0,10)}`}>
    <BdError message={typeof sp.error==="string"?sp.error:undefined}/>
    {sp.duplicateOf&&typeof sp.duplicateOf==="string"&&<div className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">Possible duplicate based on normalized contact information. This company remains available for a separate enquiry. <Link className="underline" href={`/companies/${sp.duplicateOf}`}>Review matching record</Link></div>}
    <div className="flex flex-wrap gap-3"><BdLink href="/companies">← Companies</BdLink><BdLink href={`/companies/${id}/balance`}>Company balance</BdLink><BdLink href={`/payments/new?company=${id}`}>Record payment</BdLink></div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
      <BdCard title="Enquiries">
        <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Date</th><th>Service</th><th>Status</th><th>Assignee</th></tr></thead><tbody>{detail.enquiries.map((e)=><tr key={e.id}><td><Link className="text-primary hover:underline" href={`/enquiries/${e.id}`}>{e.enquiryDate}</Link></td><td>{services.find((x)=>x.id===e.serviceTypeId)?.name??"—"}</td><td>{e.status}</td><td>{users.find((x)=>x.id===e.assigneeId)?.name??"Unassigned"}</td></tr>)}{!detail.enquiries.length&&<tr><td colSpan={4} className="py-6 text-center text-muted-foreground">No enquiries yet.</td></tr>}</tbody></table></div>
      </BdCard>
      {manageable&&<BdCard title="Create enquiry"><form action={createEnquiryAction} className="grid gap-3">
        <input type="hidden" name="companyId" value={id}/>
        <label className={labelClass}>Enquiry date<input className={inputClass} type="date" name="enquiryDate" required defaultValue={new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})}/></label>
        <label className={labelClass}>Contact<input className={inputClass} name="contact" defaultValue={detail.company.contact??""}/></label>
        <label className={labelClass}>Phone<input className={inputClass} name="phone" defaultValue={detail.company.phone??""}/></label>
        <label className={labelClass}>Email<input className={inputClass} type="email" name="email" defaultValue={detail.company.email??""}/></label>
        <label className={labelClass}>Lead source<select className={inputClass} name="leadSourceId" defaultValue=""><option value="">Choose source</option>{sources.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className={labelClass}>Service type<select className={inputClass} name="serviceTypeId" defaultValue=""><option value="">Choose service</option>{services.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className={labelClass}>Description<textarea className={`${inputClass} min-h-20 py-2`} name="description" required maxLength={4000}/></label>
        <label className={labelClass}>Assignee<select className={inputClass} name="assigneeId" defaultValue=""><option value="">Unassigned</option>{users.filter((x)=>!x.banned).map((x)=><option key={x.id} value={x.id}>{x.name} · {x.role??"viewer"}</option>)}</select></label>
        <label className={labelClass}>Priority<select className={inputClass} name="priority"><option>normal</option><option>high</option><option>low</option></select></label>
        <label className={labelClass}>Notes<textarea className={`${inputClass} min-h-16 py-2`} name="notes" maxLength={4000}/></label>
        <button className={buttonClass}>Create enquiry</button>
      </form></BdCard>}
    </div>
  </BdPage>
}
