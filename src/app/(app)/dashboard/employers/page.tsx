import { Suspense } from "react"
import type { Metadata } from "next"
import { PageSkeleton } from "@/components/page-skeleton"
import type { SearchParams } from "@/lib/period"
import { LeadPage } from "../leads/lead-desk"

export const metadata: Metadata = { title: "Employers" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <LeadPage type="employer" searchParams={searchParams} />
    </Suspense>
  )
}
