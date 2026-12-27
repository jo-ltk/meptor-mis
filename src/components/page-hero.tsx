import { HoverLink as Link } from "@/components/hover-link"
import { HeroFiltersSheet } from "@/components/page-hero-client"
import { OtherTabs } from "@/components/records/action-menu"
import { foldTabs } from "@/lib/fold-tabs"
import { cn } from "@/lib/utils"
import { GlidePill } from "@/components/sdk/glide-pill"
import { TAB, TAB_LIST } from "@/components/sdk/styles"

export type HeroTab = { label: string; href: string; active?: boolean }

/** The green the header stands on (.crown-ground in globals.css). Inside a `relative isolate` element; `card` fills one card instead. */
export function CrownGround({ card }: { card?: boolean }) {
  return <span aria-hidden data-print="hide" data-card={card || undefined} className="crown-ground" />
}

/**
 * The top of every page, on the same green as the top bar above it: title, one line about it, page tabs, filters and ONE main button.
 * Controls in it need no classes of their own: hero-scope makes an outline button a see-through chip and the main one white.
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
  /** One quiet line under the title. */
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
  /** Phones: the top bar already says the title, so only tabs and buttons stay. With filters the rest opens from a "More" button. */
  phoneBar?: boolean
  className?: string
}) {
  // A lone button sits beside the title, which keeps the header low.
  const beside = tabs?.length || filters ? null : action
  const hasBottom = !!(tabs?.length || filters)
  const inMore = phoneBar && !!filters
  const manyTabs = !!tabs && tabs.length > 4
  // A greeting is not in the top bar, a page name is.
  const inTopBar = phoneBar && typeof title === "string"
  const { shown, rest } = foldTabs(tabs ?? [], (t) => !!t.active)
  return (
    <section
      aria-labelledby="page-hero-title"
      className={cn("hero-scope relative isolate grid min-w-0 gap-3 pb-3 md:gap-4 md:pb-5", className)}
    >
      <CrownGround />
      {/* The title keeps at least 14rem; buttons that do not fit beside it go below. */}
      <div
        className={cn("relative z-10 flex flex-wrap items-start gap-3", inTopBar && (hasBottom || !(tools || beside)) && "max-md:sr-only")}
      >
        <div className={cn("min-w-0 flex-[1_1_14rem]", inTopBar && (chips ? "max-md:self-center" : "max-md:sr-only"))}>
          {eyebrow && <p className={cn("text-caption text-muted-foreground", inTopBar && "max-md:hidden")}>{eyebrow}</p>}
          <h1 id="page-hero-title" className={cn("text-page-title break-words text-balance text-foreground", inTopBar && "max-md:sr-only")}>
            {title}
          </h1>
          {(subtitle || chips) && (
            <div
              className={cn(
                "mt-1 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-muted-foreground",
                inTopBar && "max-md:mt-0",
              )}
            >
              {subtitle && <div className={cn("min-w-0 break-words", phoneBar && "max-md:hidden")}>{subtitle}</div>}
              {chips && <div className={cn("contents", phoneBar && !inTopBar && "max-md:hidden")}>{chips}</div>}
            </div>
          )}
        </div>
        {(tools || beside) && (
          <div
            data-print="hide"
            className={cn(
              "flex max-w-full min-w-0 flex-wrap items-center gap-2 [&>*]:shrink-0",
              // Phones: the main button takes the whole line.
              inTopBar && "max-md:w-full max-md:[&>:last-child]:flex-1",
            )}
          >
            {tools}
            {beside}
          </div>
        )}
      </div>

      {hasBottom && (
        <div
          className={cn(
            "flex min-w-0 gap-3 max-md:flex-col md:items-center md:justify-between",
            inMore && "max-md:flex-row max-md:items-center",
          )}
        >
          {tabs?.length ? (
            <nav aria-label={tabsLabel} data-print="hide" className={cn("flex min-w-0 items-center gap-1", phoneBar && "max-md:flex-1")}>
              <div className={cn(TAB_LIST, "min-w-0", (phoneBar || manyTabs) && "max-md:flex max-md:w-full max-md:*:grow")}>
                <GlidePill />
                {shown.map((t) => (
                  <Link key={t.href} href={t.href} aria-current={t.active ? "page" : undefined} className={TAB}>
                    {t.label}
                  </Link>
                ))}
              </div>
              <OtherTabs tabs={rest} />
            </nav>
          ) : (
            <span className="hidden md:block" />
          )}
          {(filters || action) && (
            <div
              data-print="hide"
              className={cn(
                // Phone: controls share the row (one control fills it); md+: natural width, right-aligned.
                "flex min-w-0 flex-wrap items-center gap-2 max-md:[&>*]:min-w-fit max-md:[&>*]:flex-1 md:justify-end",
                inMore && "max-md:shrink-0",
              )}
            >
              {filters && (
                <>
                  <div className="hidden min-w-0 flex-wrap items-center gap-2 md:flex">{filters}</div>
                  <HeroFiltersSheet count={filterCount} className="md:hidden" label={inMore ? "More" : undefined}>
                    {inMore && (
                      <div className="grid gap-2 text-body-sm text-muted-foreground">
                        {subtitle}
                        <div className="flex flex-wrap gap-x-4 gap-y-1">{chips}</div>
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

/** A fact about the data, as quiet text: label, value, and a dot when it is a status. */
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
        // The header is dark in both themes, so the dots are the light ones there.
        "inline-flex max-w-full items-center gap-1.5 [--destructive:#f08a80] [--success:#5fc796] [--warning:#f0a35a] text-caption text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0",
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
      {value !== undefined && <span className="font-medium text-foreground tabular-nums">{value}</span>}
    </span>
  )
}
