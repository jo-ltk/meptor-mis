import { Suspense } from "react"
import { asc } from "drizzle-orm"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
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
      <Suspense fallback={<CandidateFormSkeleton />}>
        <NewCandidateForm />
      </Suspense>
    </PageContainer>
  )
}

/**
 * Shown while the stages and sources load. It used to be an empty box, so on a cold first visit the page looked blank
 * (no form) for seconds; this keeps the form's shape on screen and announces that it is loading.
 */
function CandidateFormSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading the candidate form"
      className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_24rem]"
    >
      <div className="grid min-w-0 gap-4">
        {[4, 5, 1].map((fields, i) => (
          <div key={i} className="grid gap-4 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
            <Skeleton className="h-5 w-40" />
            <div className="grid gap-4 sm:grid-cols-2">
              {Array.from({ length: fields }, (_, j) => (
                <div key={j} className="grid gap-1.5">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="grid gap-4 rounded-2xl border border-border bg-card p-4 shadow-xs sm:p-5">
        <Skeleton className="h-5 w-32" />
        {Array.from({ length: 4 }, (_, j) => (
          <Skeleton key={j} className="h-10 w-full" />
        ))}
        <Skeleton className="h-11 w-full" />
      </div>
      <span className="sr-only">Loading the form…</span>
    </div>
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
