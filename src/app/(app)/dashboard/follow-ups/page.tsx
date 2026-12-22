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
import { followUpsOverview } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { can } from "@/lib/permissions"
import { CompleteFollowUp } from "./complete-follow-up"
import { isModuleEnabledFor } from "@/lib/modules/access"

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

/**
 * Follow-ups that have passed or are coming up: candidate, employer and HR service leads (latest imported data), and the pending
 * follow-up tasks of Business Development enquiries. The two come from separate records, so they are listed under their own headings;
 * the tiles count both.
 */
async function Content({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAreaPage("bd-follow-ups", "bd:view")
  const sp = await searchParams
  // Follow-ups use leads only: skip income, payments and targets.
  const ctx = await reportContext(searchParams, { money: false })
  const m = ctx.engine
  const canComplete = can(ctx.user.role, "imports:manage")
  const byDate = (a: RLead, b: RLead) =>
    a.nextFollowUp! < b.nextFollowUp! ? -1 : a.nextFollowUp! > b.nextFollowUp! ? 1 : a.id < b.id ? -1 : 1
  const overdue = m.followUpsOverdue({ from: "2000-01-01", to: ctx.today }).sort(byDate)
  const upcoming = m.followUpsDue({ from: ctx.today, to: addDays(ctx.today, DUE_DAYS) }).sort(byDate)
  const dueToday = upcoming.filter((l) => l.nextFollowUp === ctx.today)
  const raw = first(sp.show)
  const show: Show | null = raw === "overdue" || raw === "today" || raw === "week" ? raw : null
  const showOverdue = show === null || show === "overdue"
  const showDue = show !== "overdue"
  const withBd = clientProfile() !== "recruitment" && (await isModuleEnabledFor(ctx.user, "business-development"))
  const bd = withBd
    ? await followUpsOverview({
        today: ctx.today,
        days: DUE_DAYS,
        ...(showOverdue ? { overdue: { cursor: first(sp.bocursor) } } : {}),
        ...(showDue ? { due: { cursor: first(sp.bucursor), todayOnly: show === "today" } } : {}),
      })
    : null
  const count = {
    overdue: overdue.length + (bd?.overdue ?? 0),
    today: dueToday.length + (bd?.today ?? 0),
    week: upcoming.length + (bd?.week ?? 0),
  }
  const oldestDate = [overdue[0]?.nextFollowUp, bd?.oldest].filter((d): d is string => !!d).sort()[0]
  const oldest = oldestDate ? daysBetween(oldestDate, ctx.today) : 0
  /** "12 recruitment · 3 Business Development": what a total is made of. */
  const split = (leads: number, tasks: number | undefined, plain: string) =>
    bd ? `${formatInt(leads)} recruitment · ${formatInt(tasks)} Business Development` : plain

  /** Tile link: keeps the other query params (period, scope) and swaps only `show`. */
  const href = (v: Show | null) => {
    const q = new URLSearchParams()
    for (const [k, val] of Object.entries(sp))
      if (!["show", "ocursor", "ucursor", "bocursor", "bucursor"].includes(k) && typeof val === "string") q.set(k, val)
    if (v) q.set("show", v)
    const t = q.toString()
    return t ? `?${t}` : "?"
  }

  const tiles: { key: Show | null; label: string; value: string; hint: string; tone: string }[] = [
    {
      key: "overdue",
      label: "Overdue",
      value: formatInt(count.overdue),
      hint: split(overdue.length, bd?.overdue, "date has passed"),
      tone: "bg-destructive-soft text-destructive",
    },
    {
      key: "today",
      label: "Due today",
      value: formatInt(count.today),
      hint: split(dueToday.length, bd?.today, "needs action now"),
      tone: "bg-warning-soft text-warning",
    },
    {
      key: "week",
      label: `Next ${DUE_DAYS} days`,
      value: formatInt(count.week),
      hint: split(upcoming.length, bd?.week, "including today"),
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
                {canComplete && (
                  <TableHead scope="col" className="px-2 sm:px-4">
                    Action
                  </TableHead>
                )}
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
                        colSpan={canComplete ? 7 : 6}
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
                    {canComplete && (
                      <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5">
                        <CompleteFollowUp key={date} target={{ kind: "lead", id: l.id, date }} name={l.name} today={ctx.today} />
                      </TableCell>
                    )}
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

  const bdRows = (list: NonNullable<NonNullable<typeof bd>["dueList"]>, total: number, late: boolean, cursorParam: string) => (
    <>
      <BdFollowUpRows rows={list.rows} today={ctx.today} late={late} canComplete={can(ctx.user.role, "bd:assigned:write")} />
      <BdCursorPager
        total={total}
        shown={list.rows.length}
        prevCursor={list.prevCursor}
        nextCursor={list.nextCursor}
        params={sp as Record<string, string | string[] | undefined>}
        path="/dashboard/follow-ups"
        cursorParam={cursorParam}
      />
    </>
  )
  /** One heading's content: a sub-list per kind of record when Business Development is on, the leads alone otherwise. */
  const lists = (leads: React.ReactNode, tasks: React.ReactNode) =>
    bd ? (
      <>
        <div role="group" aria-label="Recruitment leads" className="flex flex-col gap-2">
          <h3 className="text-label text-muted-foreground">Recruitment leads</h3>
          {leads ?? <p className="text-body-sm text-muted-foreground">No recruitment leads here.</p>}
        </div>
        <div role="group" aria-label="Business Development" className="flex flex-col gap-2">
          <h3 className="text-label text-muted-foreground">Business Development</h3>
          {tasks ?? <p className="text-body-sm text-muted-foreground">No Business Development follow-ups here.</p>}
        </div>
      </>
    ) : (
      leads
    )
  const dueCount = show === "today" ? count.today : count.week
  const dueList = show === "today" ? dueToday : upcoming

  return (
    <PageContainer>
      <PageHero
        eyebrow="Needs attention"
        title="Follow-ups"
        subtitle={
          bd
            ? "Recruitment leads and Business Development enquiries whose next follow-up date has passed or is coming up"
            : "Open leads whose next follow-up date has passed or is coming up"
        }
        chips={<DataFreshness imports={ctx.imports} today={ctx.today} activityDate={ctx.engine.latestActivityDate()} />}
      />
      {!count.overdue && !count.week ? (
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
                title={`Overdue (${formatInt(count.overdue)})`}
                description="The follow-up date is before today, oldest first"
              />
              {count.overdue ? (
                lists(
                  overdue.length ? rows(overdue, true, "ocursor") : null,
                  bd?.overdueList ? bdRows(bd.overdueList, bd.overdue, true, "bocursor") : null,
                )
              ) : (
                <Notice icon={CircleCheckIcon}>Nothing is overdue.</Notice>
              )}
            </section>
          )}
          {showDue && (
            <section aria-labelledby="fu-upcoming" className="flex flex-col gap-3">
              <SectionHeading
                id="fu-upcoming"
                title={
                  show === "today" ? `Due today (${formatInt(dueCount)})` : `Due in the next ${DUE_DAYS} days (${formatInt(dueCount)})`
                }
                description={show === "today" ? "Follow-up date is today" : "Today up to and including the seventh day from now"}
              />
              {dueCount ? (
                lists(
                  dueList.length ? rows(dueList, false, "ucursor") : null,
                  bd?.dueList ? bdRows(bd.dueList, dueCount - dueList.length, false, "bucursor") : null,
                )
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

type BdTask = NonNullable<Awaited<ReturnType<typeof followUpsOverview>>["dueList"]>["rows"][number]

function BdFollowUpRows({ rows, today, late, canComplete }: { rows: BdTask[]; today: string; late: boolean; canComplete: boolean }) {
  const cell = "h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5"
  return (
    <div className="rounded-md border border-border bg-card p-1 shadow-sm [&_th:first-child]:rounded-l-sm [&_th:last-child]:rounded-r-sm">
      <Table>
        <TableHeader>
          <TableRow>
            {["Company", "Next action", "Enquiry status", "Owner", "Follow-up date", ...(canComplete ? ["Action"] : [])].map((h) => (
              <TableHead key={h} scope="col" className="px-2 sm:px-4">
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ task, enquiry, company, assignee }) => {
            const days = late ? daysBetween(task.scheduledDate, today) : 0
            return (
              <TableRow key={task.id}>
                <TableCell className={cn(cell, late ? overdueStrip(days) : undefined)}>
                  <Link href={`/dashboard/enquiries/${enquiry.id}`} className="font-medium hover:underline">
                    {company.name}
                  </Link>
                </TableCell>
                <TableCell className={cell}>{task.nextAction || "—"}</TableCell>
                <TableCell className={cell}>{enquiry.status}</TableCell>
                <TableCell className={cell}>
                  <OwnerChip name={assignee} avatar={false} />
                </TableCell>
                <TableCell className={cn(cell, "text-muted-foreground")}>
                  <span className="inline-flex items-center gap-2">
                    {formatDate(task.scheduledDate)}
                    {late && <OverdueBadge days={days} />}
                  </span>
                </TableCell>
                {canComplete && (
                  <TableCell className={cell}>
                    <CompleteFollowUp
                      target={{ kind: "bd", enquiryId: enquiry.id, taskId: task.id }}
                      name={company.name}
                      today={today}
                    />
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
