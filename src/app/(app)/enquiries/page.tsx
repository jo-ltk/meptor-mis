import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { BdCard, BdPage, buttonClass, inputClass, tableClass } from "@/components/business-development/shared"
import { ENQUIRY_STATUSES } from "@/lib/business-development/rules"
import { listEnquiries } from "@/lib/business-development/service"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Enquiries"}
export default function EnquiriesPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const sp=await searchParams, all=await listEnquiries(typeof sp.q==="string"?sp.q:""), status=typeof sp.status==="string"?sp.status:""
  const rows=status?all.filter((x)=>x.enquiry.status===status):all
  return <BdPage title="Enquiries" subtitle="Company enquiries and follow-up activity">
    <div className="flex flex-wrap gap-3"><Link className="text-primary underline-offset-4 hover:underline" href="/companies">Companies</Link><Link className="text-primary underline-offset-4 hover:underline" href="/business-development">BD dashboard</Link></div>
    <BdCard title="Enquiry pipeline">
      <form className="mb-4 flex flex-wrap gap-2" method="get"><input className={`${inputClass} max-w-sm`} name="q" placeholder="Search company, status, description" defaultValue={typeof sp.q==="string"?sp.q:""}/><select className={`${inputClass} max-w-xs`} name="status" defaultValue={status}><option value="">All statuses</option>{ENQUIRY_STATUSES.map((x)=><option key={x}>{x}</option>)}</select><button className={buttonClass}>Filter</button></form>
      <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Date</th><th>Company</th><th>Service</th><th>Source</th><th>Assignee</th><th>Status</th><th>Description</th></tr></thead><tbody>{rows.map((x)=><tr key={x.enquiry.id}><td>{x.enquiry.enquiryDate}</td><td><Link className="text-primary hover:underline" href={`/enquiries/${x.enquiry.id}`}>{x.company.name}</Link></td><td>{x.service?.name??"—"}</td><td>{x.source?.name??"—"}</td><td>{x.assignee??"Unassigned"}</td><td><Badge variant={x.enquiry.status==="Interested"?"default":x.enquiry.status==="Not Interested"||x.enquiry.status==="Closed - No Response"?"destructive":"secondary"}>{x.enquiry.status}</Badge></td><td className="max-w-xs truncate">{x.enquiry.description}</td></tr>)}{!rows.length&&<tr><td colSpan={7} className="py-8 text-center text-muted-foreground">No enquiries match these filters.</td></tr>}</tbody></table></div>
    </BdCard>
  </BdPage>
}
