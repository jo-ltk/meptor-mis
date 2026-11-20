import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdError, BdPage, buttonClass, inputClass, labelClass, tableClass } from "@/components/business-development/shared"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { listCompanies } from "@/lib/business-development/service"
import { createCompanyAction } from "../business-development/actions"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Companies"}
export default function CompaniesPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const [user,sp]=await Promise.all([requirePage("bd:view"),searchParams]), items=await listCompanies(typeof sp.q==="string"?sp.q:"")
  return <BdPage title="Companies" subtitle="Business Development company records">
    <BdError message={typeof sp.error==="string"?sp.error:undefined}/>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <BdCard title="Company directory">
        <form className="mb-4 flex gap-2" method="get"><input className={inputClass} name="q" placeholder="Search company, phone, email" defaultValue={typeof sp.q==="string"?sp.q:""}/><button className={buttonClass}>Search</button></form>
        <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Company</th><th>Contact</th><th>Industry</th><th>Enquiries</th></tr></thead><tbody>{items.map((x)=><tr key={x.id}><td><Link className="font-medium text-primary hover:underline" href={`/companies/${x.id}`}>{x.name}</Link></td><td>{x.contact??"—"}<div className="text-xs text-muted-foreground">{x.phone??x.email??""}</div></td><td>{x.industry??"—"}</td><td><Link className="text-primary hover:underline" href={`/companies/${x.id}`}>Open</Link></td></tr>)}{!items.length&&<tr><td colSpan={4} className="py-8 text-center text-muted-foreground">No companies found.</td></tr>}</tbody></table></div>
      </BdCard>
      {can(user.role,"bd:manage")&&<BdCard title="Add company"><form action={createCompanyAction} className="grid gap-3">
        <label className={labelClass}>Company name<input name="name" className={inputClass} required maxLength={180}/></label>
        <label className={labelClass}>Industry<input name="industry" className={inputClass} maxLength={120}/></label>
        <label className={labelClass}>Contact person<input name="contact" className={inputClass} maxLength={180}/></label>
        <label className={labelClass}>Phone<input name="phone" className={inputClass} maxLength={80}/></label>
        <label className={labelClass}>Email<input type="email" name="email" className={inputClass} maxLength={180}/></label>
        <label className={labelClass}>Address<input name="address" className={inputClass} maxLength={600}/></label>
        <label className={labelClass}>Notes<textarea name="notes" className={`${inputClass} min-h-20 py-2`} maxLength={4000}/></label>
        <button className={buttonClass}>Create company</button>
      </form></BdCard>}
    </div>
  </BdPage>
}
