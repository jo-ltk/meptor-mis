import { Suspense } from "react"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { getDb } from "@/db"
import { today } from "@/lib/dates"
import { getConfig } from "@/lib/settings"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { cvAutofillAvailability } from "@/lib/cv-autofill/service"
import { CandidateForm } from "./candidate-form"

export const metadata = { title: "Add candidate" }

export default function NewCandidatePage() {
  return (
    <Suspense
      fallback={
        <PageContainer>
          <div className="min-h-72" />
        </PageContainer>
      }
    >
      <NewCandidateContent />
    </Suspense>
  )
}

async function NewCandidateContent() {
  const user = await requirePage("imports:manage")
  await requireModulePage("recruitment")
  await requirePartPage("candidates")
  const [config, cvAutofill] = await Promise.all([
    withActiveOrganisationContext(user.id, user.activeOrganisationId, () => getConfig(getDb())),
    cvAutofillAvailability(user),
  ])
  const stages = config.stageRows
    .filter((stage) => stage.leadType === "candidate" && stage.isActive)
    .map((stage) => ({ value: String(stage.id), label: stage.label }))
  const sources = config.sourceRows.filter((source) => source.isActive).map((source) => ({ value: String(source.id), label: source.name }))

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
      <CandidateForm sources={sources} stages={stages} today={today("Asia/Kolkata")} cvAutofill={cvAutofill} />
    </PageContainer>
  )
}
