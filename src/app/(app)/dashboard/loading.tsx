import { Skeleton } from "@/components/ui/skeleton"

/**
 * Instant loading skeleton for dashboard navigation (Next.js loading UI):
 * staff see structure immediately instead of a frozen previous page while
 * the server loads data. Perceived-speed improvement, no data change.
 */
export default function DashboardLoading() {
  return (
    <div className="grid gap-4 p-4 md:p-6" aria-busy="true" aria-label="Loading">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-9 w-32" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
      <Skeleton className="h-64 w-full" />
      <div className="grid gap-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    </div>
  )
}
