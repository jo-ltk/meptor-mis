import { requireAreaPage } from "@/lib/session"
import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { CircleCheckIcon } from "lucide-react"
import { LEAD_PATH } from "@/lib/assistant/links"
import { DataFreshness } from "@/components/data-freshness"
import { EmptyState } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { OverdueBadge, overdueStrip } from "@/components/sdk/overdue-badge"
import { OwnerChip } from "@/components/sdk/owner-chip"
import { SourceBadge } from "@/components/sdk/source-badge"
import { StageBadge } from "@/components/sdk/stage-badge"
import { TypeBadge } from "@/components/sdk/type-badge"
import { Notice, SectionHeading } from "@/components/sdk/surface"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { addDays, daysBetween, formatDate } from "@/lib/dates"
import { PLATFORM_LABEL } from "@/lib/domain"
import { formatInt } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import { first, type SearchParams } from "@/lib/period"
import type { RLead } from "@/lib/reporting/engine"
import { cn } from "@/lib/utils"
import { BdCursorPager } from "@/components/business-development/shared"
import { pageInMemory } from "@/lib/pagination"

export const metadata: Metadata = { title: "Follow-ups" }

const SHOWN = 100
const DUE_DAYS = 7

type Show = "overdue" | "today" | "week"

export default function FollowUpsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={2} charts={0} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

/** Leads whose next follow-up date has passed or is coming up, across candidate, employer and HR service leads (latest imported data). */
async function Content({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAreaPage("bd-follow-ups", "bd:view")
  const sp = await searchParams
  // Follow-ups use leads only: skip income, payments and targets.
  const ctx = await reportContext(searchParams, { money: false })
  const m = ctx.engine
  const byDate = (a: RLead, b: RLead) =>
    a.nextFollowUp! < b.nextFollowUp! ? -1 : a.nextFollowUp! > b.nextFollowUp! ? 1 : a.id < b.id ? -1 : 1
  const overdue = m.followUpsOverdue({ from: "2000-01-01", to: ctx.today }).sort(byDate)
  const upcoming = m.followUpsDue({ from: ctx.today, to: addDays(ctx.today, DUE_DAYS) }).sort(byDate)
  const dueToday = upcoming.filter((l) => l.nextFollowUp === ctx.today)
  const oldest = overdue.length ? daysBetween(overdue[0].nextFollowUp!, ctx.today) : 0

  const raw = first(sp.show)
  const show: Show | null = raw === "overdue" || raw === "today" || raw === "week" ? raw : null
  /** Tile link: keeps the other query params (period, scope) and swaps only `show`. */
  const href = (v: Show | null) => {
    const q = new URLSearchParams()
    for (const [k, val] of Object.entries(sp))
      if (k !== "show" && k !== "ocursor" && k !== "ucursor" && typeof val === "string") q.set(k, val)
    if (v) q.set("show", v)
    const t = q.toString()
    return t ? `?${t}` : "?"
  }

  const tiles: { key: Show | null; label: string; value: string; hint: string; tone: string }[] = [
    {
      key: "overdue",
      label: "Overdue",
      value: formatInt(overdue.length),
      hint: "date has passed",
      tone: "bg-destructive-soft text-destructive",
    },
    { key: "today", label: "Due today", value: formatInt(dueToday.length), hint: "needs action now", tone: "bg-warning-soft text-warning" },
    {
      key: "week",
      label: `Next ${DUE_DAYS} days`,
      value: formatInt(upcoming.length),
      hint: "including today",
      tone: "bg-accent text-primary",
    },
    {
      key: null,
      label: "Oldest overdue",
      value: oldest ? `${formatInt(oldest)} ${oldest === 1 ? "day" : "days"}` : "—",
      hint: "show everything",
      tone: "bg-muted text-foreground",
    },
  ]

  const rows = (list: RLead[], late: boolean, cursorParam: string) => {
    // Oldest first, keyset-paged on (follow-up date, id) so every follow-up is reachable.
    const page = pageInMemory(
      list,
      first(sp[cursorParam]),
      SHOWN,
      (l) => l.nextFollowUp!,
      (l) => l.id,
      false,
    )
    const shown = page.rows
    const counts = new Map<string, number>()
    for (const l of shown) counts.set(l.nextFollowUp!, (counts.get(l.nextFollowUp!) ?? 0) + 1)
    let last = ""
    return (
      <>
        <div className="rounded-md border border-border bg-card p-1 shadow-sm [&_th:first-child]:rounded-l-sm [&_th:last-child]:rounded-r-sm">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="px-2 sm:px-4">
                  Lead
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4">
                  Type
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4">
                  Source
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4">
                  Stage
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4">
                  Owner
                </TableHead>
                <TableHead scope="col" className="px-2 sm:px-4">
                  Follow-up date
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.flatMap((l) => {
                const days = late ? daysBetween(l.nextFollowUp!, ctx.today) : 0
                const date = l.nextFollowUp!
                const isNewDate = date !== last
                last = date
                const stage = m.currentStage(l)
                const out = []
                if (isNewDate) {
                  out.push(
                    <TableRow key={`g-${date}`} className="hover:bg-transparent">
                      <TableCell
                        colSpan={6}
                        className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 h-auto bg-transparent pt-4 pb-1.5 text-xs font-medium text-muted-foreground sm:h-auto sm:pt-4 sm:pb-1.5"
                      >
                        <span className="inline-flex items-center gap-2">
                          <span className="text-foreground">{formatDate(date)}</span>
                          <span>
                            · {formatInt(counts.get(date)!)} {counts.get(date) === 1 ? "lead" : "leads"}
                          </span>
                          {late && <OverdueBadge days={days} />}
                        </span>
                      </TableCell>
                    </TableRow>,
                  )
                }
                out.push(
                  <TableRow key={l.id}>
                    <TableCell className={cn("h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5", late ? overdueStrip(days) : undefined)}>
                      <Link href={`${LEAD_PATH[l.type]}?scope=all&lead=${l.id}`} className="font-medium hover:underline">
                        {l.name}
                      </Link>
                    </TableCell>
                    <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">
                      <TypeBadge type={l.type} />
                    </TableCell>
                    <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">
                      <SourceBadge source={l.sourceName ?? PLATFORM_LABEL[l.platform]} />
                    </TableCell>
                    <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">
                      <StageBadge label={stage?.label ?? "?"} category={stage?.category} />
                    </TableCell>
                    <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">
                      <OwnerChip name={l.assignedTo} avatar={false} />
                    </TableCell>
                    <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-muted-foreground">{formatDate(date)}</TableCell>
                  </TableRow>,
                )
                return out
              })}
            </TableBody>
          </Table>
        </div>
        <BdCursorPager
          total={page.total}
          start={page.offset}
          shown={shown.length}
          prevCursor={page.prevCursor}
          nextCursor={page.nextCursor}
          params={sp as Record<string, string | string[] | undefined>}
          path="/dashboard/follow-ups"
          cursorParam={cursorParam}
        />
      </>
    )
  }

  const showOverdue = show === null || show === "overdue"
  const showDue = show !== "overdue"
  const dueList = show === "today" ? dueToday : upcoming

  return (
    <PageContainer>
      <PageHero
        eyebrow="Needs attention"
        title="Follow-ups"
        subtitle="Open leads whose next follow-up date has passed or is coming up"
        chips={<DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />}
      />
      {!overdue.length && !upcoming.length ? (
        <EmptyState
          mascot="loafing-cat"
          title="You're all caught up"
          description={`No follow-ups are overdue or due in the next ${DUE_DAYS} days. New ones appear here as their dates come near.`}
        />
      ) : (
        <>
          <nav aria-label="Filter follow-ups" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tiles.map((t) => {
              const active = t.key === show
              return (
                <Link
                  key={t.label}
                  href={href(t.key)}
                  scroll={false}
                  aria-current={active ? "true" : undefined}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-xl px-4 py-3 outline-offset-2 transition-shadow hover:shadow-card",
                    t.tone,
                    active && "ring-2 ring-primary",
                  )}
                >
                  <span className="text-xs font-medium opacity-80">{t.label}</span>
                  <span className="text-2xl leading-tight font-semibold tabular-nums">{t.value}</span>
                  <span className="text-caption opacity-70">{t.hint}</span>
                </Link>
              )
            })}
          </nav>
          {showOverdue && (
            <section aria-labelledby="fu-overdue" className="flex flex-col gap-3">
              <SectionHeading
                id="fu-overdue"
                title={`Overdue (${formatInt(overdue.length)})`}
                description="The follow-up date is before today, oldest first"
              />
              {overdue.length ? rows(overdue, true, "ocursor") : <Notice icon={CircleCheckIcon}>Nothing is overdue.</Notice>}
            </section>
          )}
          {showDue && (
            <section aria-labelledby="fu-upcoming" className="flex flex-col gap-3">
              <SectionHeading
                id="fu-upcoming"
                title={
                  show === "today"
                    ? `Due today (${formatInt(dueList.length)})`
                    : `Due in the next ${DUE_DAYS} days (${formatInt(dueList.length)})`
                }
                description={show === "today" ? "Follow-up date is today" : "Today up to and including the seventh day from now"}
              />
              {dueList.length ? (
                rows(dueList, false, "ucursor")
              ) : (
                <Notice icon={CircleCheckIcon}>
                  {show === "today" ? "Nothing is due today." : `Nothing is due in the next ${DUE_DAYS} days.`}
                </Notice>
              )}
            </section>
          )}
        </>
      )}
    </PageContainer>
  )
}
