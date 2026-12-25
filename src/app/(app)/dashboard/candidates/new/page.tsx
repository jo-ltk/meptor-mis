import { Suspense } from "react"
import { asc } from "drizzle-orm"
import { HoverLink as Link } from "@/components/hover-link"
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
import { organisationPageData } from "@/lib/organisation-context"
import { isTransientDbError } from "@/lib/db-retry"
import { requireCurrentOrgId } from "@/db/rls"
import { orgRenderContext } from "@/lib/org-render-context"
import { candidateSuggestions } from "@/lib/recruitment/candidate-list"
import { defaultAssignee } from "@/lib/recruitment/team"
import type { CandidateSuggestions } from "../candidate-fields"
import { CandidateForm } from "./candidate-form"

export const metadata = { title: "Add candidate" }

type Query = Promise<{ platform?: string }>

export default function NewCandidatePage({ searchParams }: { searchParams: Query }) {
  return (
    <PageContainer>
      <PageHero
        eyebrow="Candidates"
        title="Add a candidate"
        subtitle="Type the details, or drop in a CV and let it fill the form."
        action={
          <Button nativeButton={false} variant="outline" render={<Link href="/dashboard/candidates" />}>
            <ArrowLeftIcon />
            Back to candidates
          </Button>
        }
      />
      <Suspense fallback={<CandidateFormSkeleton />}>
        <NewCandidateForm searchParams={searchParams} />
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
      className="mx-auto grid w-full max-w-3xl! gap-5 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-6"
    >
      <Skeleton className="h-20 w-full" />
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 6 }, (_, j) => (
          <div key={j} className="grid gap-1.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
      </div>
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <span className="sr-only">Loading the form…</span>
    </div>
  )
}

async function NewCandidateForm({ searchParams }: { searchParams: Query }) {
  const { platform } = await searchParams
  // Sequential gates + queries: each gate already fans out internally, and parallel page queries
  // against the small session pool crashed this page ("Something went wrong") under burst load.
  // Transient failures retry inside the session/org-context layer; if the pool is still full after
  // that, degrade to a friendly reload card instead of the crash boundary.
  let stageRows, sourceRows, suggestions, defaultOwner
  try {
    const user = await requirePage("leads:edit")
    await requireModulePage("recruitment")
    await requirePartPage("candidates")
    // Only stages + sources, not the full config loader's 5 tables: aliases/lookups are never used here.
    ;[stageRows, sourceRows, suggestions] = await organisationPageData("candidate-form", user, [], async (tx) => {
      const stages = await getStages(tx)
      const sources = await tx
        .select()
        .from(s.leadSources)
        .where(inCurrentOrg(s.leadSources.organisationId))
        .orderBy(asc(s.leadSources.sortOrder))
      const { settings } = await orgRenderContext(user.id, requireCurrentOrgId())
      const suggestions = await candidateSuggestions(tx, {
        organisationId: requireCurrentOrgId(),
        isDemo: settings.dataMode === "demo",
      })
      return [stages, sources, suggestions satisfies CandidateSuggestions] as const
    })
    defaultOwner = defaultAssignee(suggestions.team, user.name)
  } catch (error) {
    if (!isTransientDbError(error)) throw error
    return (
      <div role="alert" className="grid gap-3 rounded-2xl border border-border bg-card p-5 shadow-xs">
        <p className="font-medium">The server is busy right now.</p>
        <p className="text-sm text-muted-foreground">
          The candidate form could not load its stages and sources. Wait a few seconds and reload.
        </p>
        <Button nativeButton={false} variant="outline" render={<Link href="/dashboard/candidates/new" />}>
          Reload form
        </Button>
      </div>
    )
  }
  const stages = stageRows
    .filter((stage) => stage.leadType === "candidate" && stage.isActive)
    .map((stage) => ({ value: String(stage.id), label: stage.label }))
  const active = sourceRows.filter((source) => source.isActive)
  const sources = active.map((source) => ({ value: String(source.id), label: source.name }))
  return (
    <CandidateForm
      sources={sources}
      stages={stages}
      today={today("Asia/Kolkata")}
      suggestions={suggestions}
      defaultOwner={defaultOwner}
      // Opened from an Ads page: the source is already known.
      defaultSource={platform && String(active.find((x) => x.platform === platform)?.id ?? "")}
    />
  )
}
