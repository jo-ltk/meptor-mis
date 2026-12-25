import { PageDrawn } from "@/lib/page-drawn"

/**
 * Page body: PageHero → KPI row → charts → tables, max 1440px.
 * Canonical page gutter (navbar, skeleton, banners match it): p-4, md:p-5, same at lg —
 * the old lg:px-3/lg:pt-3 made laptop padding smaller than tablet and misaligned the hero.
 * Bottom padding clears the floating assistant; on phones the layout's own spacer does.
 */
export function PageContainer({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] min-w-0 flex-1 flex-col gap-4 p-4 max-md:gap-3 max-md:pt-3 max-md:pb-0 md:gap-5 md:p-5 md:pb-[calc(5.5rem+env(safe-area-inset-bottom))] [&>*]:max-w-full [&>*]:min-w-0">
      <PageDrawn>{children}</PageDrawn>
    </div>
  )
}
