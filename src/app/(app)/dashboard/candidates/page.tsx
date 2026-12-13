import { Suspense } from "react"
import type { Metadata } from "next"
import { PageSkeleton } from "@/components/page-skeleton"
import type { SearchParams } from "@/lib/period"
import { LeadModule } from "../lead-module"

export const metadata: Metadata = { title: "Candidate leads" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={4} />}>
      <LeadModule type="candidate" searchParams={searchParams} path="/dashboard/candidates" />
    </Suspense>
  )
}
