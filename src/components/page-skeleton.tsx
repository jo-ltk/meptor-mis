import { HeroMenuButton } from "@/components/page-hero-client"
import { KpiCardSkeleton } from "@/components/dashboard/kpi-card"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

/** Loading layout shaped like the final page: hero band · KPI row · chart cards. */
export function PageSkeleton({ cards = 4, charts = 2 }: { cards?: number; charts?: number }) {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 p-4 md:p-6 lg:px-3 lg:pt-3" aria-busy="true" aria-label="Loading">
      <div className="hero-surface hero-scope rounded-2xl px-5 pt-6 pb-6 sm:px-6 lg:pt-8">
        <div className="flex items-start gap-3">
          <HeroMenuButton className="-ml-1" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-3.5 w-40 bg-hero-chip" />
            <Skeleton className="h-9 w-64 max-w-full bg-hero-chip" />
          </div>
        </div>
        <div className="mt-5 flex gap-2">
          <Skeleton className="h-7 w-32 rounded-full bg-hero-chip" />
          <Skeleton className="h-7 w-28 rounded-full bg-hero-chip" />
        </div>
      </div>
      {cards > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: cards }).map((_, i) => (
            <KpiCardSkeleton key={i} />
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: charts }).map((_, i) => (
          <Card key={i}>
            <CardHeader>
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-56" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-[200px] w-full rounded-lg md:h-[240px]" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
