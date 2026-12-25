import { Suspense } from "react"
import type { Metadata } from "next"
import { PageSkeleton } from "@/components/page-skeleton"
import type { SearchParams } from "@/lib/period"
import { adsTab } from "../../ads-module"
import { LeadModule } from "../../lead-module"

export const metadata: Metadata = { title: "Google Ads statistics" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={4} />}>
      <Statistics searchParams={searchParams} />
    </Suspense>
  )
}

async function Statistics({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const type = adsTab(await searchParams)
  return <LeadModule key={type} type={type} platform="google" searchParams={searchParams} />
}
