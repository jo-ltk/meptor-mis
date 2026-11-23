import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { Badge } from "@/components/ui/badge"
import { BdCard, BdPage, BdPager, buttonClass, inputClass, secondaryButtonClass, str, tableClass } from "@/components/business-development/shared"
import { ENQUIRY_STATUSES } from "@/lib/business-development/rules"
import { assignableEmployees, enquiryPage, followUpQueue } from "@/lib/business-development/service"
import { requirePage } from "@/lib/session"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Enquiries"}
export default function EnquiriesPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton variant="table" />}><Content searchParams={searchParams}/></Suspense>
}

const QUEUES={due:"Follow-ups due today",overdue:"Overdue follow-ups",upcoming:"Upcoming follow-ups (next 7 days)"} as const

async function Content({searchParams}:Props){
  const [sp,user]=await Promise.all([searchParams,requirePage("bd:view")])
  const status=str(sp.status), assignee=str(sp.assignee), queueKey=str(sp.queue) as keyof typeof QUEUES
  const queue=queueKey in QUEUES?queueKey:undefined
  const [result,employees,tasks]=await Promise.all([
    enquiryPage({search:str(sp.q),status:(ENQUIRY_STATUSES as readonly string[]).includes(status)?status:undefined,assigneeId:user.role==="employee"?undefined:assignee||undefined,page:Number(str(sp.page))||1}),
    assignableEmployees(),
    queue?followUpQueue(queue):Promise.resolve(null),
  ])
  return <BdPage title="Enquiries" subtitle="Company enquiries and follow-up activity">
    <div className="flex flex-wrap gap-2">{(Object.keys(QUEUES) as (keyof typeof QUEUES)[]).map((k)=><Link key={k} className={queue===k?buttonClass:secondaryButtonClass} href={`/enquiries?queue=${k}`}>{QUEUES[k]}</Link>)}<Link className="self-center text-primary underline-offset-4 hover:underline" href="/companies">Companies</Link></div>
    {queue&&tasks&&<BdCard title={QUEUES[queue]}><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Scheduled</th><th>Company</th><th>Next action</th><th>Assignee</th><th>Enquiry status</th></tr></thead><tbody>{tasks.map((t)=><tr key={t.task.id}><td className={queue==="overdue"?"font-semibold text-destructive":""}>{t.task.scheduledDate}</td><td><Link className="text-primary hover:underline" href={`/enquiries/${t.enquiry.id}`}>{t.company.name}</Link></td><td>{t.task.nextAction}</td><td>{t.assignee??"Unassigned"}</td><td>{t.enquiry.status}</td></tr>)}{!tasks.length&&<tr><td colSpan={5} className="py-6 text-center text-muted-foreground">Nothing in this queue.</td></tr>}</tbody></table></div><Link className="mt-3 inline-block text-sm text-primary hover:underline" href="/enquiries">Clear queue view</Link></BdCard>}
    <BdCard title="Enquiry pipeline">
      <form className="mb-4 flex flex-wrap gap-2" method="get">
        <LiveSearchInput className={`${inputClass} max-w-sm`} aria-label="Search enquiries" placeholder="Search company, contact, status, description" defaultValue={str(sp.q)}/>
        <select className={`${inputClass} max-w-xs`} name="status" aria-label="Status" defaultValue={status}><option value="">All statuses</option>{ENQUIRY_STATUSES.map((x)=><option key={x}>{x}</option>)}</select>
        {user.role!=="employee"&&<select className={`${inputClass} max-w-xs`} name="assignee" aria-label="Assignee" defaultValue={assignee}><option value="">All assignees</option><option value="none">Unassigned</option>{employees.map((e)=><option key={e.id} value={e.id}>{e.name}</option>)}</select>}
        <button className={buttonClass}>Filter</button>
      </form>
      <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Date</th><th>Company</th><th>Service</th><th>Source</th><th>Assignee</th><th>Priority</th><th>Status</th><th>Description</th></tr></thead><tbody>{result.rows.map((x)=><tr key={x.enquiry.id}><td>{x.enquiry.enquiryDate}</td><td><Link className="text-primary hover:underline" href={`/enquiries/${x.enquiry.id}`}>{x.company.name}</Link></td><td>{x.service?.name??"—"}</td><td>{x.source?.name??"—"}</td><td>{x.assignee??"Unassigned"}</td><td className="capitalize">{x.enquiry.priority}</td><td><Badge variant={x.enquiry.status==="Interested"?"default":x.enquiry.status==="Not Interested"||x.enquiry.status==="Closed - No Response"?"destructive":"secondary"}>{x.enquiry.status}</Badge></td><td className="max-w-xs truncate">{x.enquiry.description}</td></tr>)}{!result.rows.length&&<tr><td colSpan={8} className="py-8 text-center text-muted-foreground">No enquiries match these filters.</td></tr>}</tbody></table></div>
      <BdPager {...result} params={sp} path="/enquiries"/>
    </BdCard>
  </BdPage>
}
