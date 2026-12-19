import { Suspense } from "react"
import { asc } from "drizzle-orm"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import * as s from "@/db/schema"
import { today } from "@/lib/dates"
import { getStages, inCurrentOrg } from "@/lib/settings"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { cvAutofillAvailability } from "@/lib/cv-autofill/service"
import { CandidateForm } from "./candidate-form"

export const metadata = { title: "Add candidate" }

export default function NewCandidatePage() {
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
      <Suspense fallback={<div className="min-h-72" aria-hidden />}>
        <NewCandidateForm />
      </Suspense>
    </PageContainer>
  )
}

async function NewCandidateForm() {
  // The three gates share the memoised session/module lookups; run them together instead of one after another.
  const [user] = await Promise.all([requirePage("imports:manage"), requireModulePage("recruitment"), requirePartPage("candidates")])
  // Only stages + sources (2 parallel queries), not the full config loader's 5 tables: aliases/lookups are never used here.
  const [stageRows, sourceRows] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, (tx) =>
    Promise.all([
      getStages(tx),
      tx.select().from(s.leadSources).where(inCurrentOrg(s.leadSources.organisationId)).orderBy(asc(s.leadSources.sortOrder)),
    ]),
  )
  const stages = stageRows
    .filter((stage) => stage.leadType === "candidate" && stage.isActive)
    .map((stage) => ({ value: String(stage.id), label: stage.label }))
  const sources = sourceRows.filter((source) => source.isActive).map((source) => ({ value: String(source.id), label: source.name }))
  return <CandidateForm sources={sources} stages={stages} today={today("Asia/Kolkata")} cvAutofill={cvAutofillAvailability()} />
}
