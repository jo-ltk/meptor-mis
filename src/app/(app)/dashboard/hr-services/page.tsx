import { Suspense } from "react"
import type { Metadata } from "next"
import { PageSkeleton } from "@/components/page-skeleton"
import type { SearchParams } from "@/lib/period"
import { LeadPage } from "../leads/lead-desk"

export const metadata: Metadata = { title: "Other HR services" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <LeadPage type="hr_service" searchParams={searchParams} />
    </Suspense>
  )
}
