import { Suspense } from "react"
import { asc } from "drizzle-orm"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { PageContainer } from "@/components/page-header"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { PageHero } from "@/components/page-hero"
import * as s from "@/db/schema"
import { today } from "@/lib/dates"
import { getStages, inCurrentOrg } from "@/lib/settings"
import { requireModulePage, requirePage, requirePartPage } from "@/lib/session"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { cvAutofillAvailability } from "@/lib/cv-autofill/service"
import { isTransientDbError } from "@/lib/db-retry"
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
      {...PAGE_LOADING}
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
  // Sequential gates + queries: each gate already fans out internally, and parallel page queries
  // against the small session pool crashed this page ("Something went wrong") under burst load.
  // Transient failures retry inside the session/org-context layer; if the pool is still full after
  // that, degrade to a friendly reload card instead of the crash boundary.
  let stageRows, sourceRows
  try {
    const user = await requirePage("imports:manage")
    await requireModulePage("recruitment")
    await requirePartPage("candidates")
    // Only stages + sources, not the full config loader's 5 tables: aliases/lookups are never used here.
    ;[stageRows, sourceRows] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
      const stages = await getStages(tx)
      const sources = await tx
        .select()
        .from(s.leadSources)
        .where(inCurrentOrg(s.leadSources.organisationId))
        .orderBy(asc(s.leadSources.sortOrder))
      return [stages, sources] as const
    })
  } catch (error) {
    if (!isTransientDbError(error)) throw error
    return (
      <div role="alert" className="grid gap-3 rounded-2xl border border-border bg-card p-5 shadow-xs">
        <p className="font-medium">The server is busy right now.</p>
        <p className="text-sm text-muted-foreground">The candidate form could not load its stages and sources. Wait a few seconds and reload.</p>
        <Button nativeButton={false} variant="outline" render={<Link href="/dashboard/candidates/new" />}>
          Reload form
        </Button>
      </div>
    )
  }
  const stages = stageRows
    .filter((stage) => stage.leadType === "candidate" && stage.isActive)
    .map((stage) => ({ value: String(stage.id), label: stage.label }))
  const sources = sourceRows.filter((source) => source.isActive).map((source) => ({ value: String(source.id), label: source.name }))
  return <CandidateForm sources={sources} stages={stages} today={today("Asia/Kolkata")} cvAutofill={cvAutofillAvailability()} />
}
