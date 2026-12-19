import { PageSkeleton } from "@/components/page-skeleton"

/**
 * Instant loading skeleton for dashboard navigation (Next.js loading UI): the same shape the pages'
 * own Suspense fallbacks use, so the first click shows structure at once and nothing jumps or
 * changes skeleton halfway through loading.
 */
export default function DashboardLoading() {
  return <PageSkeleton cards={8} charts={4} />
}
