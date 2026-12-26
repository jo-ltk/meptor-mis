import { KpiCardSkeleton } from "@/components/dashboard/kpi-card"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

type Variant = "dashboard" | "pulse" | "table" | "detail" | "form"

/**
 * Loading layout shaped like the final page, so nothing jumps when data arrives.
 * - dashboard (default): hero band · KPI row · chart cards
 * - pulse: the Dashboard, Week and Month: money goal · next action · three figures
 * - table: hero · filter bar · table rows (list pages)
 * - detail: hero · summary band · field grid · line items (record pages)
 * - form: hero · form fields (create / settings pages)
 */
export function PageSkeleton({
  cards = 4,
  charts = 2,
  variant = "dashboard",
  rows = 8,
}: {
  cards?: number
  charts?: number
  variant?: Variant
  rows?: number
}) {
  return (
    <div
      {...PAGE_LOADING}
      className="wait-in mx-auto flex w-full max-w-[1440px] min-w-0 flex-1 flex-col gap-4 p-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:gap-5 md:p-5 md:pb-[calc(5.5rem+env(safe-area-inset-bottom))] [&>*]:max-w-full [&>*]:min-w-0"
      aria-busy="true"
      aria-label="Loading"
    >
      <HeroSkeleton phoneBar={variant === "pulse" || variant === "table"} />
      {/* No animated mascot here: fetching/running a Lottie while the page loads only competes with it. */}
      <p className="loading-line text-center text-body-sm text-muted-foreground" role="status">
        Loading…
      </p>
      {variant === "pulse" && (
        <div className="grid gap-3 lg:grid-cols-5 lg:gap-4">
          <Skeleton className="h-44 rounded-2xl lg:col-span-2 lg:h-72" />
          <Skeleton className="h-52 rounded-2xl lg:col-span-3 lg:h-72" />
          <Skeleton className="h-20 rounded-2xl lg:col-span-5 lg:h-32" />
        </div>
      )}
      {variant === "table" && <TableSkeleton rows={rows} />}
      {variant === "detail" && <DetailSkeleton />}
      {variant === "form" && <FormSkeleton />}
      {variant === "dashboard" && (
        <>
          {cards > 0 && (
            <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: cards }).map((_, i) => (
                <KpiCardSkeleton key={i} />
              ))}
            </div>
          )}
          {charts > 0 && (
            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              {Array.from({ length: charts }).map((_, i) => (
                <Card key={i}>
                  <CardHeader>
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-3.5 w-56" />
                  </CardHeader>
                  <CardContent>
                    {/* Same box as ChartCard's default plot (h-[180px] md:h-[220px]) plus its legend
                        row, so the card height does not change when the chart arrives. */}
                    <Skeleton className="h-[180px] w-full rounded-lg md:h-[220px]" />
                    <div className="mt-3 flex gap-4" aria-hidden>
                      <Skeleton className="h-3.5 w-20" />
                      <Skeleton className="h-3.5 w-20" />
                      <Skeleton className="h-3.5 w-20" />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function HeroSkeleton({ phoneBar }: { phoneBar: boolean }) {
  return (
    <>
      {phoneBar && <div className="hero-surface relative isolate h-14 shrink-0 overflow-hidden rounded-2xl md:hidden" />}
      <div
        className={cn(
          "hero-surface hero-scope relative isolate overflow-hidden rounded-2xl px-4 pt-5 pb-5 sm:px-6 sm:pt-6 sm:pb-6 lg:pt-8",
          phoneBar && "max-md:hidden",
        )}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 space-y-3">
            <Skeleton className="h-3.5 w-40 bg-hero-chip" />
            <Skeleton className="h-9 w-64 max-w-full bg-hero-chip" />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 sm:mt-4">
          <Skeleton className="h-7 w-32 rounded-full bg-hero-chip" />
          <Skeleton className="h-7 w-28 rounded-full bg-hero-chip" />
        </div>
      </div>
    </>
  )
}

/** Column widths vary per row so the placeholder reads as real data, not a grid of identical bars. */
const COLS = ["w-[22%]", "w-[16%]", "w-[14%]", "w-[12%]", "w-[10%]"]
const JITTER = ["", "w-4/5", "w-3/5", "w-11/12", "w-2/3"]

export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 md:px-5">
        <Skeleton className="h-9 w-full max-w-xs" />
        <Skeleton className="h-9 w-28" />
        <Skeleton className="h-9 w-28" />
        <Skeleton className="ml-auto h-9 w-24" />
      </div>
      <div className="flex gap-4 border-b bg-muted/40 px-4 py-3 md:px-5">
        {COLS.map((w, i) => (
          <div key={i} className={w}>
            <Skeleton className="h-3 w-2/3" />
          </div>
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-4 border-b px-4 py-3.5 last:border-b-0 md:px-5">
          {COLS.map((w, c) => (
            <div key={c} className={w}>
              <Skeleton className={`h-3.5 ${JITTER[(r + c) % JITTER.length] || "w-full"}`} />
            </div>
          ))}
        </div>
      ))}
    </Card>
  )
}

function DetailSkeleton() {
  return (
    <>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i} className="gap-2">
            <CardContent className="space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-28" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <Skeleton className="h-4 w-40" />
          </CardHeader>
          <CardContent className="grid gap-x-4 gap-y-5 sm:grid-cols-2 md:gap-x-5">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className={`h-4 ${i % 3 === 0 ? "w-3/4" : "w-1/2"}`} />
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-4 w-32" />
          </CardHeader>
          <CardContent className="space-y-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <TableSkeleton rows={4} />
    </>
  )
}

function FormSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-3.5 w-72 max-w-full" />
      </CardHeader>
      <CardContent className="grid gap-x-4 gap-y-5 sm:grid-cols-2 md:gap-x-5">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
        <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-32" />
        </div>
      </CardContent>
    </Card>
  )
}
