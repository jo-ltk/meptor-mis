import Link from "next/link"
import { HeroFiltersSheet, HeroMenuButton } from "@/components/page-hero-client"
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
  className?: string
}) {
  const hasBottom = !!(tabs?.length || filters || action)
  return (
    <section
      aria-labelledby="page-hero-title"
      className={cn(
        "hero-surface hero-scope relative isolate overflow-hidden rounded-2xl px-5 pt-6 sm:px-6 lg:pt-8",
        tabs?.length ? "pb-0" : "pb-6",
        className
      )}
    >
      <div className="flex items-start gap-3">
        <HeroMenuButton className="-ml-1 shrink-0" />
        <div className="min-w-0 flex-1">
          {eyebrow && <p className="text-body-sm text-hero-muted">{eyebrow}</p>}
          <h1 id="page-hero-title" className="mt-1.5 text-section-title text-hero-foreground text-balance md:text-hero-title">
            {title}
            {subtitle && (
              <span className="block font-normal text-hero-muted">
                <span className="sr-only"> – </span>
                {subtitle}
              </span>
            )}
          </h1>
        </div>
        {tools && (
          <div data-print="hide" className="flex shrink-0 items-center gap-2">
            {tools}
          </div>
        )}
      </div>

      {chips && <div className="mt-4 flex flex-wrap items-center gap-2">{chips}</div>}

      {hasBottom && (
        <div className={cn("mt-6 flex flex-col-reverse gap-4 md:flex-row md:items-end md:justify-between", !tabs?.length && "mt-5")}>
          {tabs?.length ? (
            <nav aria-label={tabsLabel} data-print="hide" className="-mx-1 flex min-w-0 overflow-x-auto px-1 [scrollbar-width:none]">
              {tabs.map((t) => (
                <Link
                  key={t.href}
                  href={t.href}
                  aria-current={t.active ? "page" : undefined}
                  className={cn(
                    "relative inline-flex h-10 shrink-0 items-center rounded-t-[12px] px-3 text-label whitespace-nowrap outline-none transition-colors duration-150",
                    "focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:ring-inset",
                    t.active
                      ? "bg-hero-chip text-hero-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-hero-foreground"
                      : "text-hero-muted hover:text-hero-foreground"
                  )}
                >
                  {t.label}
                </Link>
              ))}
            </nav>
          ) : (
            <span className="hidden md:block" />
          )}
          {(filters || action) && (
            <div data-print="hide" className={cn("flex flex-wrap items-center gap-2 md:justify-end", tabs?.length && "md:pb-3")}>
              {filters && (
                <>
                  <div className="hidden flex-wrap items-center gap-2 md:flex">{filters}</div>
                  <HeroFiltersSheet count={filterCount} className="md:hidden">
                    {filters}
                  </HeroFiltersSheet>
                </>
              )}
              {action}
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
        className
      )}
    >
      {tone && (
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", tone === "success" ? "bg-success" : tone === "warning" ? "bg-warning" : "bg-destructive")}
        />
      )}
      {icon}
      <span className="truncate">{label}</span>
      {value !== undefined && <span className="font-semibold text-hero-foreground tabular-nums">{value}</span>}
    </span>
  )
}
