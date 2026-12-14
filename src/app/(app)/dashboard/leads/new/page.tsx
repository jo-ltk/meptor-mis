import Link from "next/link"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { EmployerStatusInputs, HrStatusInputs, LeadDateInputs } from "@/components/lead-form-fields"
import { PendingSubmit } from "@/components/pending-submit"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getDb } from "@/db"
import { today } from "@/lib/dates"
import { getConfig } from "@/lib/settings"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { createRecruitmentLeadAction } from "../../candidate-actions"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export const metadata = { title: "Add recruitment record" }
export const instant = false
export default async function NewLeadPage({ searchParams }: { searchParams: Promise<{type?:string;error?:string|string[]}> }) {
  const user=await requirePage("imports:manage")
  const query=await searchParams
  const type=query.type==="employer"?"employer":"hr_service"
  await requireModulePage(type==="employer"?"recruitment":"hr-services")
  if(type==="employer") await requirePartPage("employers")
  const config=await withActiveOrganisationContext(user.id, user.activeOrganisationId, ()=>getConfig(getDb()))
  const stages=config.stageRows.filter(x=>x.leadType===type&&x.isActive)
  const error=Array.isArray(query.error)?query.error[0]:query.error
  const title=type==="employer"?"Add an employer":"Add an HR service enquiry"
  return <PageContainer><PageHero eyebrow="Recruitment" title={title} action={<Button nativeButton={false} variant="outline" render={<Link href={type==="employer"?"/dashboard/employers":"/dashboard/hr-services"}/>}>Back to list</Button>}/>
    {error&&<Alert variant="destructive"><AlertTitle>Record not saved</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
    <Card className="max-w-3xl"><CardHeader><CardTitle>{type==="employer"?"Employer details":"HR service details"}</CardTitle><CardDescription>Fields marked required must be completed. Duplicate phone and email matches are checked before saving.</CardDescription></CardHeader><CardContent>
      <form action={createRecruitmentLeadAction} className="grid gap-4 sm:grid-cols-2"><input type="hidden" name="leadType" value={type}/>
        <label className="grid gap-1 sm:col-span-2">Name<Input name="name" required maxLength={180}/></label>
        <label className="grid gap-1">Enquiry date<Input name="enquiryDate" type="date" defaultValue={today("Asia/Kolkata")} required/></label>
        <label className="grid gap-1">Source<select name="sourceId" className="h-9 rounded-md border bg-card px-3" required defaultValue=""><option value="" disabled>Choose source</option>{config.sourceRows.filter(x=>x.isActive).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className="grid gap-1">Stage<select name="stageId" className="h-9 rounded-md border bg-card px-3" required defaultValue=""><option value="" disabled>Choose stage</option>{stages.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <label className="grid gap-1">Contact person<Input name="contactPerson" maxLength={180}/></label><label className="grid gap-1">Phone<Input name="phone" type="tel" maxLength={80}/></label><label className="grid gap-1">Email<Input name="email" type="email" maxLength={254}/></label><label className="grid gap-1">Location<Input name="location" maxLength={180}/></label>
        {type==="employer"?<><label className="grid gap-1">Positions required<Input name="positionsRequired" type="number" min="0" step="1"/></label><label className="grid gap-1">Payment model<Input name="paymentModel" maxLength={100}/></label><label className="grid gap-1 sm:col-span-2">Fee discussion<Input name="feeDiscussion" maxLength={1000}/></label><EmployerStatusInputs/></>:<><label className="grid gap-1">Service type<Input name="serviceType" maxLength={180}/></label><label className="grid gap-1">Follow-up date<Input name="followUpDate" type="date"/></label><HrStatusInputs/></>}
        <label className="grid gap-1">Assigned to<Input name="assignedTo" maxLength={180}/></label>
        <LeadDateInputs type={type} max={today("Asia/Kolkata")}/>
        <label className="grid gap-1 sm:col-span-2">{type==="hr_service"?"Remarks":"Other / notes"}<textarea className="min-h-24 rounded-md border bg-card px-3 py-2" name="notes" maxLength={4000}/></label>
        <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" name="confirmDuplicate" value="yes"/><span>Save as a separate record even if the same phone or email exists</span></label>
        <div className="flex gap-2 sm:col-span-2"><PendingSubmit>Save record</PendingSubmit><Button nativeButton={false} variant="outline" render={<Link href={type==="employer"?"/dashboard/employers":"/dashboard/hr-services"}/>}>Cancel</Button></div>
      </form></CardContent></Card>
  </PageContainer>
}
