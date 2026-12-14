import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { BdCard, BdError, BdPage, BdCursorPager, BdSaved, buttonClass, inputClass, labelClass, str, tableClass } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { companyPage, findCompanyDuplicates } from "@/lib/business-development/service"
import { createCompanyAction } from "../business-development/actions"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Companies"}
export default function CompaniesPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton variant="table" />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const [user,sp]=await Promise.all([requireAreaPage("bd-companies","bd:view"),searchParams])
  const result=await companyPage({search:str(sp.q),cursor:str(sp.cursor)||undefined})
  const dupeIds=str(sp.duplicates).split(",").filter(Boolean)
  const dupes=dupeIds.length?await findCompanyDuplicates({name:str(sp.name),phone:str(sp.phone),email:str(sp.email)}):[]
  return <BdPage title="Companies" subtitle="Business Development company records">
    <BdError message={str(sp.error)||undefined}/>
    <BdSaved saved={sp.saved}/>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
      <BdCard title="Company directory">
        <form className="mb-4 flex gap-2" method="get"><LiveSearchInput className={inputClass} aria-label="Search companies" placeholder="Search name, contact, phone, email, industry" defaultValue={str(sp.q)}/><button className={buttonClass}>Search</button></form>
        {!result.rows.length?<p className="py-8 text-center text-muted-foreground">No companies found.</p>:<>
        <ul className="divide-y divide-border sm:hidden" aria-label="Companies">{result.rows.map(({company:x,enquiries})=><li key={x.id}><Link href={`/dashboard/companies/${x.id}`} className="flex items-start justify-between gap-3 py-3"><span className="min-w-0"><span className="block truncate font-medium text-primary">{x.name}</span><span className="block truncate text-sm">{x.contact??"—"}</span><span className="block truncate text-xs text-muted-foreground">{[x.phone??x.email,x.industry].filter(Boolean).join(" · ")}</span></span><span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">{enquiries} {enquiries===1?"enquiry":"enquiries"}</span></Link></li>)}</ul>
        <div className="hidden overflow-x-auto sm:block"><table className={tableClass}><thead><tr><th>Company</th><th>Contact</th><th>Industry</th><th>Enquiries</th></tr></thead><tbody>{result.rows.map(({company:x,enquiries})=><tr key={x.id}><td><Link className="font-medium text-primary hover:underline" href={`/dashboard/companies/${x.id}`}>{x.name}</Link></td><td>{x.contact??"—"}<div className="text-xs text-muted-foreground">{x.phone??x.email??""}</div></td><td>{x.industry??"—"}</td><td>{enquiries}</td></tr>)}</tbody></table></div>
        </>}
        <BdCursorPager total={result.total} shown={result.rows.length} prevCursor={result.prevCursor} nextCursor={result.nextCursor} params={sp} path="/dashboard/companies"/>
      </BdCard>
      {can(user.role,"bd:manage")&&<BdCard title="Add company"><form action={createCompanyAction} className="grid gap-3" id="add-company">
        {dupes.length>0&&<div role="alert" className="grid gap-2 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm">
          <strong>Possible duplicate company</strong>
          <p>These existing records share the same name, phone or email:</p>
          <ul className="list-disc pl-5">{dupes.map((d)=><li key={d.id}><Link className="underline" href={`/dashboard/companies/${d.id}`}>{d.name}</Link>{d.email?` · ${d.email}`:""}{d.phone?` · ${d.phone}`:""}</li>)}</ul>
          <label className="flex items-center gap-2 font-medium"><input type="checkbox" name="confirmDuplicate" value="yes" required/> This is a different company — create it anyway</label>
        </div>}
        <label className={labelClass}>Company name<input name="name" className={inputClass} required maxLength={180} defaultValue={str(sp.name)}/></label>
        <label className={labelClass}>Industry<input name="industry" className={inputClass} maxLength={120} defaultValue={str(sp.industry)}/></label>
        <label className={labelClass}>Contact person<input name="contact" className={inputClass} maxLength={180} defaultValue={str(sp.contact)}/></label>
        <label className={labelClass}>Phone<input name="phone" type="tel" className={inputClass} maxLength={80} pattern="[0-9+()\-\s]{6,40}" title="Digits, spaces, +, ( ) and - only" defaultValue={str(sp.phone)}/></label>
        <label className={labelClass}>Email<input type="email" name="email" className={inputClass} maxLength={180} defaultValue={str(sp.email)}/></label>
        <label className={labelClass}>Address<input name="address" className={inputClass} maxLength={600} defaultValue={str(sp.address)}/></label>
        <label className={labelClass}>Notes<textarea name="notes" className={`${inputClass} min-h-20 py-2`} maxLength={4000} defaultValue={str(sp.notes)}/></label>
        <SubmitButton className={buttonClass}>Create company</SubmitButton>
      </form></BdCard>}
    </div>
  </BdPage>
}
