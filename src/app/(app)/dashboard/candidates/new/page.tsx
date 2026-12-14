import { Suspense } from "react"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { LeadDateInputs } from "@/components/lead-form-fields"
import { PendingSubmit } from "@/components/pending-submit"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getDb } from "@/db"
import { today } from "@/lib/dates"
import { getConfig } from "@/lib/settings"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { createCandidateAction } from "../../candidate-actions"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export const metadata = { title: "Add candidate" }

export default function NewCandidatePage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  return (
    <Suspense fallback={<PageContainer><div className="min-h-72" /></PageContainer>}>
      <NewCandidateContent searchParams={searchParams} />
    </Suspense>
  )
}

async function NewCandidateContent({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const user = await requirePage("imports:manage")
  await requireModulePage("recruitment")
  await requirePartPage("candidates")
  const [{ error }, config] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, () => Promise.all([searchParams, getConfig(getDb())]))
  const stages = config.stageRows.filter((stage) => stage.leadType === "candidate" && stage.isActive)
  const sources = config.sourceRows.filter((source) => source.isActive)
  const message = Array.isArray(error) ? error[0] : error

  return (
    <PageContainer>
      <PageHero
        eyebrow="Candidate leads"
        title="Add a candidate"
        subtitle="Enter one candidate without uploading a spreadsheet."
        action={
          <Button nativeButton={false} variant="outline" render={<Link href="/dashboard/candidates" />}>
            <ArrowLeftIcon />
            Back to candidates
          </Button>
        }
      />
      {message && (
        <Alert variant="destructive">
          <AlertTitle>Candidate not saved</AlertTitle>
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>Candidate information</CardTitle>
          <CardDescription>Name, enquiry date, source and current stage are required.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={createCandidateAction} className="grid gap-5 sm:grid-cols-2">
            <label className="grid gap-2 text-sm font-medium sm:col-span-2">
              Candidate name <span className="text-destructive">*</span>
              <Input name="name" required maxLength={180} autoFocus />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Enquiry date <span className="text-destructive">*</span>
              <Input name="enquiryDate" type="date" defaultValue={today("Asia/Kolkata")} required />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Lead source <span className="text-destructive">*</span>
              <select name="sourceId" required defaultValue="" className="h-9 rounded-md border border-input bg-card px-3 text-sm">
                <option value="" disabled>Select a source</option>
                {sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Current stage <span className="text-destructive">*</span>
              <select name="stageId" required defaultValue="" className="h-9 rounded-md border border-input bg-card px-3 text-sm">
                <option value="" disabled>Select a stage</option>
                {stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.label}</option>)}
              </select>
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Phone <span className="font-normal text-muted-foreground">(optional)</span>
              <Input name="phone" type="tel" maxLength={80} />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Email <span className="font-normal text-muted-foreground">(optional)</span>
              <Input name="email" type="email" maxLength={254} />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Job role <span className="font-normal text-muted-foreground">(optional)</span>
              <Input name="jobRole" maxLength={180} />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Location <span className="font-normal text-muted-foreground">(optional)</span>
              <Input name="location" maxLength={180} />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              Assigned to <span className="font-normal text-muted-foreground">(optional)</span>
              <Input name="assignedTo" maxLength={180} />
            </label>
            <LeadDateInputs type="candidate" max={today("Asia/Kolkata")} />
            <label className="grid gap-2 text-sm font-medium sm:col-span-2">
              Other / notes <span className="font-normal text-muted-foreground">(optional)</span>
              <textarea name="notes" rows={4} maxLength={4000} className="rounded-md border border-input bg-card px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="confirmDuplicate" value="yes" /> Save even if a candidate with the same phone or email already exists
            </label>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <PendingSubmit size="lg">Save candidate</PendingSubmit>
              <Button nativeButton={false} variant="outline" render={<Link href="/dashboard/candidates" />}>Cancel</Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </PageContainer>
  )
}
