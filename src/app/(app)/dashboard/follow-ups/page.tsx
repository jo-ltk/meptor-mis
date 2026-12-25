import { getCurrentUser, requireAreaPage } from "@/lib/session"
import { Suspense } from "react"
import type { Metadata } from "next"
import { HoverLink } from "@/components/hover-link"
import { CircleCheckIcon, PhoneIcon } from "lucide-react"
import { LEAD_PATH } from "@/lib/assistant/links"
import { DataFreshness } from "@/components/data-freshness"
import { EmptyState } from "@/components/empty-state"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { OverdueBadge } from "@/components/sdk/overdue-badge"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Notice, SectionHeading } from "@/components/sdk/surface"
import { RecordAvatar } from "@/components/records/record-parts"
import { buttonVariants } from "@/components/ui/button"
import { addDays, daysBetween, formatDate } from "@/lib/dates"
import { LEAD_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/domain"
import { organisationToday, reportContext } from "@/lib/page-context"
import { first, type SearchParams } from "@/lib/period"
import type { RLead } from "@/lib/reporting/engine"
import { pageInMemory } from "@/lib/pagination"
import { followUpsOverview } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { can, leadPermission } from "@/lib/permissions"
import { bdFollowUpKey, leadFollowUpKey } from "@/lib/follow-up-figures"
import { CompleteFollowUp } from "./complete-follow-up"
import { FollowUpCount, FollowUpGate, FollowUpPager, FollowUpSection, FollowUpsLeft, FollowUpsLive } from "./follow-ups-live"
import { isModuleEnabledFor } from "@/lib/modules/access"

export const metadata: Metadata = { title: "Follow-ups" }

/** Short enough to finish; the pager has the rest. */
const SHOWN = 20
const DUE_DAYS = 7

const CARD = "grid gap-4 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5"

type Show = "overdue" | "today" | "week"

/** A follow-up was just moved into a section the server had sent empty: the refreshed page lists it. */
const UPDATING = <p className="text-body-sm text-muted-foreground">Updating the list…</p>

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
 * the tabs count both. A role without report access (Employee) may not see leads: it gets its own Business Development tasks only.
 */
async function Content({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // A recruiter has no Business Development, but makes the calls to candidates and employers.
  const reader = await getCurrentUser()
  const leadsOnly = !!reader && !can(reader.role, "bd:view") && can(reader.role, "leads:view")
  const user = await requireAreaPage("bd-follow-ups", leadsOnly ? "leads:view" : "bd:view")
  const sp = await searchParams
  // reportContext sends away everyone without the permission it is given, so it only runs for roles that may see leads.
  // Follow-ups use leads only: skip income, payments and targets.
  const ctx = can(user.role, "leads:view") ? await reportContext(searchParams, { money: false, permission: "leads:view" }) : null
  const m = ctx?.engine
  const today = ctx?.today ?? (await organisationToday(user))
  const canComplete = can(user.role, "leads:edit")
  const byDate = (a: RLead, b: RLead) =>
    a.nextFollowUp! < b.nextFollowUp! ? -1 : a.nextFollowUp! > b.nextFollowUp! ? 1 : a.id < b.id ? -1 : 1
  /** "My calls": leads carry the name of the person, Business Development enquiries the account. An employee only has their own anyway. */
  const mine = first(sp.who) === "me" && user.role !== "employee"
  const myName = user.name.trim().toLowerCase()
  const wanted = (l: RLead) =>
    can(user.role, leadPermission(l.type, "view")) && (!mine || l.assignedTo?.trim().toLowerCase() === myName)
  const overdue = m?.followUpsOverdue({ from: "2000-01-01", to: today }).filter(wanted).sort(byDate) ?? []
  const upcoming =
    m
      ?.followUpsDue({ from: today, to: addDays(today, DUE_DAYS) })
      .filter(wanted)
      .sort(byDate) ?? []
  const dueToday = upcoming.filter((l) => l.nextFollowUp === today)
  const raw = first(sp.show)
  const show: Show | null = raw === "overdue" || raw === "today" || raw === "week" ? raw : null
  const showOverdue = show === null || show === "overdue"
  const showDue = show !== "overdue"
  const withBd = can(user.role, "bd:view") && clientProfile() !== "recruitment" && (await isModuleEnabledFor(user, "business-development"))
  const bd = withBd
    ? await followUpsOverview({
        today,
        days: DUE_DAYS,
        mine,
        ...(showOverdue ? { overdue: { cursor: first(sp.bocursor) } } : {}),
        ...(showDue ? { due: { cursor: first(sp.bucursor), todayOnly: show === "today" } } : {}),
      })
    : null
  const count = {
    overdue: overdue.length + (bd?.overdue ?? 0),
    today: dueToday.length + (bd?.today ?? 0),
    week: upcoming.length + (bd?.week ?? 0),
  }
  const leadKey = (l: RLead) => leadFollowUpKey(l.id, l.nextFollowUp!)
  // Oldest first, keyset-paged on (follow-up date, id) so every follow-up is reachable.
  const pageOf = (list: RLead[], cursorParam: string) =>
    pageInMemory(
      list,
      first(sp[cursorParam]),
      SHOWN,
      (l) => l.nextFollowUp!,
      (l) => l.id,
      false,
    )
  const dueList = show === "today" ? dueToday : upcoming
  const overduePage = pageOf(showOverdue ? overdue : [], "ocursor")
  const duePage = pageOf(showDue ? dueList : [], "ucursor")
  /** Every follow-up on screen: a completed one counts as confirmed when it is no longer here. */
  const serverKeys = [
    ...[...overduePage.rows, ...duePage.rows].map(leadKey),
    ...[...(bd?.overdueList?.rows ?? []), ...(bd?.dueList?.rows ?? [])].map((r) => bdFollowUpKey(r.task.id)),
  ]

  /** Tab link: keeps the other query params (period, scope) and swaps only `show`. */
  const href = (v: Show | null, onlyMine = mine) => {
    const q = new URLSearchParams()
    for (const [k, val] of Object.entries(sp))
      if (!["show", "who", "ocursor", "ucursor", "bocursor", "bucursor"].includes(k) && typeof val === "string") q.set(k, val)
    if (v) q.set("show", v)
    if (onlyMine) q.set("who", "me")
    const t = q.toString()
    return t ? `?${t}` : "?"
  }

  const tab = (key: Show | null, label: string, of: Show[]) => ({
    value: key ?? "all",
    href: href(key),
    label: (
      <>
        {label} (<FollowUpCount of={of} />)
      </>
    ),
  })

  const leadItems = (list: RLead[]): Item[] =>
    list.map((l) => {
      const stage = m?.currentStage(l)
      return {
        key: leadKey(l),
        date: l.nextFollowUp!,
        name: l.name,
        phone: l.phone,
        href: `${LEAD_PATH[l.type]}?scope=all&lead=${l.id}`,
        about: [LEAD_TYPE_LABEL[l.type], l.jobRole, l.sourceName ?? PLATFORM_LABEL[l.platform]],
        state: <StageBadge label={stage?.label ?? "?"} category={stage?.category} />,
        owner: l.assignedTo,
        action: canComplete && (
          <CompleteFollowUp key={l.nextFollowUp} target={{ kind: "lead", id: l.id, date: l.nextFollowUp! }} name={l.name} today={today} />
        ),
      }
    })
  const canCompleteBd = can(user.role, "bd:assigned:write")
  const bdItems = (list: BdTask[]): Item[] =>
    list.map(({ task, enquiry, company, assignee }) => ({
      key: bdFollowUpKey(task.id),
      date: task.scheduledDate,
      name: company.name,
      phone: company.phone,
      href: `/dashboard/enquiries/${enquiry.id}`,
      about: [task.nextAction || "No next action written"],
      state: <StageBadge label={enquiry.status} />,
      owner: assignee,
      action: canCompleteBd && (
        <CompleteFollowUp
          target={{ kind: "bd", enquiryId: enquiry.id, taskId: task.id, date: task.scheduledDate }}
          name={company.name}
          today={today}
        />
      ),
    }))
  const pager = { params: sp as Record<string, string | string[] | undefined>, path: "/dashboard/follow-ups" }

  const rows = (page: typeof duePage, cursorParam: string) => (
    <>
      <DayList items={leadItems(page.rows)} today={today} />
      <FollowUpPager
        {...pager}
        keys={page.rows.map(leadKey)}
        total={page.total}
        start={page.offset}
        shown={page.rows.length}
        prevCursor={page.prevCursor}
        nextCursor={page.nextCursor}
        cursorParam={cursorParam}
      />
    </>
  )
  const bdRows = (list: NonNullable<NonNullable<typeof bd>["dueList"]>, total: number, cursorParam: string) => (
    <>
      <DayList items={bdItems(list.rows)} today={today} />
      <FollowUpPager
        {...pager}
        keys={list.rows.map((r) => bdFollowUpKey(r.task.id))}
        total={total}
        shown={list.rows.length}
        prevCursor={list.prevCursor}
        nextCursor={list.nextCursor}
        cursorParam={cursorParam}
      />
    </>
  )
  /** One heading's content: a sub-list per kind of record when the reader sees both, otherwise the only kind they see. */
  const lists = (of: Show, leads: React.ReactNode, tasks: React.ReactNode) =>
    !ctx ? (
      tasks
    ) : bd ? (
      <>
        <div role="group" aria-label="Recruitment leads" className="grid gap-3">
          <h3 className="text-label font-semibold">
            Recruitment leads (<FollowUpCount of={of} kind="leads" />)
          </h3>
          {leads ?? <p className="text-body-sm text-muted-foreground">No recruitment leads here.</p>}
        </div>
        <div role="group" aria-label="Business Development" className="grid gap-3">
          <h3 className="text-label font-semibold">
            Business Development (<FollowUpCount of={of} kind="bd" />)
          </h3>
          {tasks ?? <p className="text-body-sm text-muted-foreground">No Business Development follow-ups here.</p>}
        </div>
      </>
    ) : (
      leads
    )
  const dueOf = show === "today" ? "today" : "week"
  const dueCount = count[dueOf]

  const whose = user.role !== "employee" && (
    <LinkTabs
      label="Whose calls to show"
      value={mine ? "me" : "all"}
      items={[
        { value: "all", label: "Everyone", href: href(show, false) },
        { value: "me", label: "My calls", href: href(show, true) },
      ]}
    />
  )

  return (
    <PageContainer>
      <PageHero
        title="Follow-ups"
        className="py-4 sm:py-4 lg:py-4"
        subtitle={
          !ctx
            ? "The Business Development enquiries to follow up, day by day."
            : bd
              ? "Who to contact in Recruitment and Business Development, day by day."
              : "Who to contact, day by day."
        }
        chips={ctx && <DataFreshness imports={ctx.imports} today={today} activityDate={ctx.engine.latestActivityDate()} />}
      />
      {!count.overdue && !count.week ? (
        <>
          {whose}
          <EmptyState
            mascot="loafing-cat"
            title={mine ? "You have no calls to make" : "You're all caught up"}
            description={`No follow-ups are overdue or due in the next ${DUE_DAYS} days. New ones appear here as their dates come near.`}
          />
        </>
      ) : (
        <FollowUpsLive
          counts={{
            overdue: { leads: overdue.length, bd: bd?.overdue ?? 0 },
            today: { leads: dueToday.length, bd: bd?.today ?? 0 },
            week: { leads: upcoming.length, bd: bd?.week ?? 0 },
          }}
          serverKeys={serverKeys}
          today={today}
          days={DUE_DAYS}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <LinkTabs
              label="Which follow-ups to show"
              value={show ?? "all"}
              items={[
                tab(null, "All", ["overdue", "week"]),
                tab("overdue", "Overdue", ["overdue"]),
                tab("today", "Today", ["today"]),
                tab("week", `Next ${DUE_DAYS} days`, ["week"]),
              ]}
            />
            {whose}
          </div>
          {showOverdue && (
            <section aria-labelledby="fu-overdue" className={CARD}>
              <SectionHeading
                id="fu-overdue"
                title={
                  <>
                    Overdue (<FollowUpCount of="overdue" />)
                  </>
                }
                description="The date has passed. Start here, oldest first."
              />
              <FollowUpSection of="overdue" empty={<Notice icon={CircleCheckIcon}>Nothing is overdue.</Notice>}>
                {count.overdue
                  ? lists(
                      "overdue",
                      overdue.length ? rows(overduePage, "ocursor") : null,
                      bd?.overdueList ? bdRows(bd.overdueList, bd.overdue, "bocursor") : null,
                    )
                  : UPDATING}
              </FollowUpSection>
            </section>
          )}
          {showDue && (
            <section aria-labelledby="fu-upcoming" className={CARD}>
              <SectionHeading
                id="fu-upcoming"
                title={
                  <>
                    {show === "today" ? "Due today" : `Due in the next ${DUE_DAYS} days`} (<FollowUpCount of={dueOf} />)
                  </>
                }
                description={show === "today" ? "Follow-up date is today" : "Today up to and including the seventh day from now"}
              />
              <FollowUpSection
                of={dueOf}
                empty={
                  <Notice icon={CircleCheckIcon}>
                    {show === "today" ? "Nothing is due today." : `Nothing is due in the next ${DUE_DAYS} days.`}
                  </Notice>
                }
              >
                {dueCount
                  ? lists(
                      dueOf,
                      dueList.length ? rows(duePage, "ucursor") : null,
                      bd?.dueList ? bdRows(bd.dueList, dueCount - dueList.length, "bucursor") : null,
                    )
                  : UPDATING}
              </FollowUpSection>
            </section>
          )}
        </FollowUpsLive>
      )}
    </PageContainer>
  )
}

type BdTask = NonNullable<Awaited<ReturnType<typeof followUpsOverview>>["dueList"]>["rows"][number]

type Item = {
  key: string
  date: string
  name: string
  phone: string | null | undefined
  href: string
  about: (string | null | undefined)[]
  state: React.ReactNode
  owner: string | null | undefined
  action: React.ReactNode
}

/** Follow-ups under the day they are for. */
function DayList({ items, today }: { items: Item[]; today: string }) {
  const days = Map.groupBy(items, (x) => x.date)
  return (
    <div className="grid gap-4">
      {[...days].map(([date, list]) => {
        const keys = list.map((x) => x.key)
        return (
          <FollowUpGate key={date} keys={keys}>
            <div>
              <p className="flex items-center gap-2 pb-1 text-caption text-muted-foreground">
                <span className="font-medium text-foreground">{date === today ? "Today" : formatDate(date)}</span>
                <FollowUpsLeft keys={keys} />
                {date < today && <OverdueBadge days={daysBetween(date, today)} />}
              </p>
              <ul className="divide-y divide-border border-y border-border">
                {list.map((x) => (
                  <FollowUpGate key={x.key} keys={[x.key]}>
                    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 text-sm transition-colors hover:bg-accent/40 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,.8fr)_minmax(0,.8fr)_minmax(17rem,auto)]">
                      <div className="flex min-w-0 items-center gap-3">
                        <RecordAvatar name={x.name} />
                        <div className="min-w-0">
                          <HoverLink
                            href={x.href}
                            className="font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                          >
                            {x.name}
                          </HoverLink>
                          <p className="text-body-sm text-muted-foreground [overflow-wrap:anywhere]">
                            {x.about.filter(Boolean).join(" · ")}
                          </p>
                        </div>
                      </div>
                      <div className="min-w-0 max-lg:order-3">{x.state}</div>
                      <p className="min-w-0 truncate text-muted-foreground max-lg:order-4 max-lg:text-right">{x.owner || "Not assigned"}</p>
                      <div className="relative z-10 flex items-center justify-end gap-2 max-lg:order-5 max-lg:col-span-2 max-lg:justify-start">
                        {x.phone ? (
                          <a
                            href={`tel:${x.phone.replace(/[^\d+]/g, "")}`}
                            aria-label={`Call ${x.name}, ${x.phone}`}
                            className={buttonVariants({ size: "sm", className: "tabular-nums max-lg:flex-1" })}
                          >
                            <PhoneIcon />
                            {x.phone}
                          </a>
                        ) : (
                          <span className="text-caption text-muted-foreground max-lg:flex-1">No phone number</span>
                        )}
                        {x.action}
                      </div>
                    </li>
                  </FollowUpGate>
                ))}
              </ul>
            </div>
          </FollowUpGate>
        )
      })}
    </div>
  )
}
