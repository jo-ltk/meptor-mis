import { Suspense } from "react"
import type { Metadata } from "next"
import { PageSkeleton } from "@/components/page-skeleton"
import type { SearchParams } from "@/lib/period"
import { AdsModule } from "../ads-module"

export const metadata: Metadata = { title: "Google Ads" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={4} />}>
      <AdsModule platform="google" path="/dashboard/google-ads" searchParams={searchParams} />
    </Suspense>
  )
}
