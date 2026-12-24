import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { ArrowLeftIcon } from "lucide-react"
import { PageSkeleton } from "@/components/page-skeleton"
import type { SearchParams } from "@/lib/period"
import { LeadModule } from "../../lead-module"

export const metadata: Metadata = { title: "Candidate statistics" }

export default function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={4} />}>
      <LeadModule
        type="candidate"
        searchParams={searchParams}
        path="/dashboard/candidates/statistics"
        list={false}
        intro={
          <Link
            href="/dashboard/candidates"
            className="inline-flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeftIcon aria-hidden className="size-4" />
            Back to candidates
          </Link>
        }
      />
    </Suspense>
  )
}
