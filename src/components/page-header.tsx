/** Page body: PageHero → KPI row → charts → tables, 24px between sections, max 1440px. */
export function PageContainer({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] min-w-0 flex-1 flex-col gap-4 p-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:gap-5 md:p-5 lg:px-3 lg:pt-3">{children}</div>
  )
}
