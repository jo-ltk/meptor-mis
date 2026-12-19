import { PageSkeleton } from "@/components/page-skeleton"
import { LoadingTimeoutNotice } from "./loading-timeout"

/**
 * Instant loading skeleton for dashboard navigation (Next.js loading UI). This boundary wraps every
 * dashboard sub-route, so it stays light (hero + one KPI row + one chart row): the old 8-card /
 * 4-chart full-shell fake dashboard rendered for every page, however small. Each page's own Suspense
 * fallback is shaped like that page and takes over as soon as its segment streams in.
 */
export default function DashboardLoading() {
  return (
    <>
      {/* If the page behind this skeleton is stuck (database outage), the notice appears after a timeout
          with a reload action instead of an infinite skeleton. error.tsx covers thrown errors. */}
      <LoadingTimeoutNotice />
      <PageSkeleton cards={4} charts={2} />
    </>
  )
}
