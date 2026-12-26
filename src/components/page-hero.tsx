import { HoverLink as Link } from "@/components/hover-link"
import { HeroFiltersSheet } from "@/components/page-hero-client"
import { OtherTabs } from "@/components/records/action-menu"
import { foldTabs } from "@/lib/fold-tabs"
import { cn } from "@/lib/utils"

export type HeroTab = { label: string; href: string; active?: boolean }

/**
 * The dark band that opens every page: eyebrow (date / period) · title · up to 3 data-fact chips ·
 * optional page tabs on its bottom edge · filters + ONE action on the right.
 * Controls passed in `filters` / `action` / `tools` render inside `hero-scope`, so stock shadcn
 * Select / outline Button become hero chips and a default Button becomes the light hero action.
 */
export function PageHero({
  eyebrow,
  title,
  subtitle,
  chips,
  tabs,
  tabsLabel = "Page sections",
  filters,
  filterCount,
  action,
  tools,
  phoneBar = false,
  className,
}: {
  eyebrow?: React.ReactNode
  title: React.ReactNode
  /** Optional second line, set in hero-muted. */
  subtitle?: React.ReactNode
  /** 0–3 facts about the data (freshness, period, import status) – use <HeroChip>. Never KPIs. */
  chips?: React.ReactNode
  tabs?: HeroTab[]
  tabsLabel?: string
  /** Page-level filters (period select, source …). Move into a Sheet under 768px. */
  filters?: React.ReactNode
  filterCount?: number
  /** At most ONE solid action (Export, Upload). */
  action?: React.ReactNode
  /** Icon buttons, top-right (help, notifications). Each needs an aria-label. */
  tools?: React.ReactNode
  /** Phones: a low band, so the page itself starts at the top. With filters only the tabs and a "More" button stay; the rest opens from it. */
  phoneBar?: boolean
  className?: string
}) {
  // A lone button sits beside the title, which keeps the band low.
  const beside = tabs?.length || filters ? null : action
  const hasBottom = !!(tabs?.length || filters)
  const inMore = phoneBar && !!filters
  const manyTabs = !!tabs && tabs.length > 4
  const { shown, rest } = foldTabs(tabs ?? [], (t) => !!t.active)
  return (
    <section
      aria-labelledby="page-hero-title"
      className={cn(
        "hero-surface hero-scope relative isolate min-w-0 overflow-hidden rounded-2xl px-4 pt-4 sm:px-6",
        tabs?.length ? "pb-0" : "pb-4",
        phoneBar && (hasBottom ? "max-md:p-1.5" : "max-md:py-2"),
        className,
      )}
    >
      {/* Phone-only depth: a second soft aqua glow (bottom-left) and a hairline highlight on the top edge. */}
      <span
        aria-hidden
        data-print="hide"
        className="pointer-events-none absolute -bottom-24 -left-20 -z-10 size-40 rounded-full bg-aqua/10 blur-3xl md:hidden"
      />
      <span
        aria-hidden
        data-print="hide"
        className="pointer-events-none absolute inset-x-8 top-0 h-px bg-linear-to-r from-transparent via-hero-foreground/35 to-transparent md:hidden"
      />

      {/* The title keeps at least ~14rem: with several tools beside it on a phone it used to shrink to a sliver and
          break into scattered letters. Tools now wrap below the title instead. */}
      <div
        className={cn("relative z-10 flex flex-wrap items-start gap-3", phoneBar && (hasBottom ? "max-md:sr-only" : "max-md:items-center"))}
      >
        <div className={cn("min-w-0 flex-[1_1_14rem]", phoneBar && "max-md:flex-1")}>
          {eyebrow && (
            <p className="flex items-center gap-2 text-overline text-hero-muted uppercase md:text-body-sm md:font-normal md:tracking-normal md:normal-case">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-aqua shadow-[0_0_8px_var(--aqua)] md:hidden" />
              <span className="min-w-0 truncate md:whitespace-normal">{eyebrow}</span>
            </p>
          )}
          <h1
            id="page-hero-title"
            className={cn(
              "mt-2 text-[1.625rem] leading-8 font-semibold tracking-tight break-words hyphens-auto text-hero-foreground text-balance sm:mt-2.5 sm:text-[1.75rem] sm:leading-9 md:mt-1.5 md:text-hero-title",
              phoneBar && "max-md:mt-0 max-md:text-xl",
            )}
          >
            {title}
          </h1>
          {subtitle && (
            <p className={cn("mt-1 text-base leading-6 font-normal break-words text-hero-muted", phoneBar && "max-md:hidden")}>
              {subtitle}
            </p>
          )}
        </div>
        {(tools || beside) && (
          <div data-print="hide" className="flex max-w-full min-w-0 flex-wrap items-center gap-2 [&>*]:shrink-0">
            {tools}
            {beside}
          </div>
        )}
      </div>

      {chips && (
        <div
          className={cn(
            "relative z-10 mt-3 flex min-w-0 flex-wrap items-center gap-2 sm:mt-4",
            phoneBar && (hasBottom || tools || beside ? "max-md:hidden" : "max-md:mt-1"),
          )}
        >
          {chips}
        </div>
      )}

      {hasBottom && (
        <div
          className={cn(
            "relative z-10 mt-4 flex flex-col-reverse gap-3 sm:gap-4 md:flex-row md:items-end md:justify-between",
            phoneBar && "max-md:mt-0 max-md:gap-1.5",
            inMore && "max-md:flex-row max-md:items-center",
          )}
        >
          {tabs?.length ? (
            <nav
              aria-label={tabsLabel}
              data-print="hide"
              className={cn(
                "-mx-1 flex min-w-0 overflow-x-auto px-1 [scrollbar-width:none]",
                phoneBar && "max-md:mx-0 max-md:flex-1 max-md:px-0",
                manyTabs && "max-md:grid max-md:grid-cols-3",
              )}
            >
              {shown.map((t) => (
                <Link
                  key={t.href}
                  href={t.href}
                  aria-current={t.active ? "page" : undefined}
                  className={cn(
                    "relative inline-flex h-10 shrink-0 items-center rounded-t-[12px] px-3 text-label whitespace-nowrap outline-none transition-colors duration-150",
                    "focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:ring-inset",
                    t.active
                      ? "bg-hero-chip text-hero-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-hero-foreground"
                      : "text-hero-muted hover:text-hero-foreground",
                    (phoneBar || manyTabs) &&
                      "max-md:h-11 max-md:flex-1 max-md:justify-center max-md:rounded-xl max-md:px-0 max-md:after:hidden",
                    !manyTabs && phoneBar && "max-md:text-base",
                    (phoneBar || manyTabs) && t.active && "max-md:bg-hero-foreground max-md:text-hero",
                  )}
                >
                  {t.label}
                </Link>
              ))}
              <OtherTabs tabs={rest} className="text-hero-muted hover:bg-hero-chip hover:text-hero-foreground focus-visible:ring-hero-foreground max-md:h-11 max-md:w-full" />
            </nav>
          ) : (
            <span className="hidden md:block" />
          )}
          {(filters || action) && (
            <div
              data-print="hide"
              className={cn(
                // Phone: controls share the row (one control fills it); md+: natural width, right-aligned.
                "flex min-w-0 flex-wrap items-center gap-2 max-md:[&>*]:min-w-fit max-md:[&>*]:flex-1 max-md:[&>a]:h-11 max-md:[&>button]:h-11 max-md:[&_button]:min-h-11 md:justify-end",
                tabs?.length ? "md:pb-3" : "border-t border-hero-line pt-3 sm:pt-4 md:border-0 md:pt-0",
                inMore && "max-md:shrink-0",
              )}
            >
              {filters && (
                <>
                  <div className="hidden min-w-0 flex-wrap items-center gap-2 md:flex">{filters}</div>
                  <HeroFiltersSheet count={filterCount} className="md:hidden" label={inMore ? "More" : undefined}>
                    {inMore && (
                      <div className="hero-surface hero-scope relative isolate overflow-hidden grid gap-2 rounded-xl p-4 text-base">
                        {subtitle}
                        <div className="flex flex-wrap gap-2">{chips}</div>
                      </div>
                    )}
                    {filters}
                    {inMore && action}
                  </HeroFiltersSheet>
                </>
              )}
              {inMore ? <div className="max-md:hidden">{action}</div> : action}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** A data-fact chip for the hero: label in hero-muted, value in bold hero-foreground, optional status dot. */
export function HeroChip({
  label,
  value,
  tone,
  icon,
  className,
}: {
  label: React.ReactNode
  value?: React.ReactNode
  tone?: "success" | "warning" | "destructive"
  icon?: React.ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        "inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-hero-line bg-hero-chip px-3 text-caption text-hero-muted [&_svg]:size-3.5 [&_svg]:shrink-0",
        className,
      )}
    >
      {tone && (
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            tone === "success" ? "bg-success" : tone === "warning" ? "bg-warning" : "bg-destructive",
          )}
        />
      )}
      {icon}
      <span className="truncate">{label}</span>
      {value !== undefined && <span className="font-semibold text-hero-foreground tabular-nums">{value}</span>}
    </span>
  )
}
