import { Suspense } from "react"
import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { CalendarClockIcon, CircleCheckIcon, ClipboardCheckIcon, FootprintsIcon, MessageSquareTextIcon, PhoneCallIcon, PhoneIcon, UsersIcon } from "lucide-react"
import { serverEnv } from "@/config/server"
import { requireCurrentOrgId } from "@/db/rls"
import { BdList, BdStatus } from "@/components/business-development/bd-list"
import { StepButton, StepHost } from "@/components/business-development/steps"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { NextUp } from "@/components/dashboard/pulse"
import { EmptyState } from "@/components/empty-state"
import { HeroGreeting } from "@/components/fun/greeting"
import { HoverLink } from "@/components/hover-link"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { RecordAvatar } from "@/components/records/record-parts"
import { OverdueBadge } from "@/components/sdk/overdue-badge"
import { Notice, SectionHeading } from "@/components/sdk/surface"
import { buttonVariants } from "@/components/ui/button"
import { bdAccess } from "@/lib/business-development/access"
import { enquiryStep } from "@/lib/business-development/next-step"
import { enquiryPage, followUpsOverview, moneyToCollect } from "@/lib/business-development/service"
import { LEAD_PATH } from "@/lib/assistant/links"
import { clientProfile } from "@/lib/client-profile"
import { nextActions } from "@/lib/dashboard/pulse"
import { addDays, daysBetween, formatDate, formatLongDate, today as todayIn } from "@/lib/dates"
import { bdFollowUpKey, leadFollowUpKey } from "@/lib/follow-up-figures"
import { LEAD_TYPE_LABEL } from "@/lib/domain"
import { formatInt } from "@/lib/format"
import { enabledModulesFor, isModuleEnabledFor, isPartEnabledFor } from "@/lib/modules/access"
import { hasOwnWork } from "@/lib/nav"
import { organisationPageData, resolveActiveOrganisationForRender } from "@/lib/organisation-context"
import { orgRenderContext } from "@/lib/org-render-context"
import { reportContext } from "@/lib/page-context"
import type { SearchParams } from "@/lib/period"
import { can, leadPermission } from "@/lib/permissions"
import { interviewsWaiting } from "@/lib/recruitment/interviews"
import { vacanciesPageData } from "@/lib/recruitment/service"
import { getCurrentUser, homePathFor, NO_ACCESS_PATH, requirePage } from "@/lib/session"
import { DayList } from "../follow-ups/day-list"
import { FollowUpsLive } from "../follow-ups/follow-ups-live"
import { bdItem, byFollowUpDate, leadItem } from "../follow-ups/items"
import { MoneyToCollect } from "../follow-ups/money-to-collect"

export const metadata: Metadata = { title: "My day" }

const PATH = "/dashboard/my-day"
const SHOWN = 5
const DAYS = 7
const LINK = "inline-flex items-center rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45 max-sm:min-h-11"

type Props = { searchParams: Promise<SearchParams> }

export default function MyDayPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={0} />}>
      <Content {...props} />
    </Suspense>
  )
}

/**
 * One person's own work: the calls, follow-ups, next steps and money that carry their name. The company's figures stay on the Dashboard.
 * Candidates, employers and vacancies are matched by the name in "Assigned to" (as in Follow-ups), Business Development by the account.
 */
async function Content({ searchParams }: Props) {
  const reader = await getCurrentUser()
  if (reader) {
    // A Viewer changes nothing, so no work can be theirs.
    if (reader.role === "viewer") redirect("/dashboard?denied=1")
    const home = await homePathFor(reader)
    if (!home) redirect(NO_ACCESS_PATH)
    // Neither Recruitment nor Business Development: an old link or bookmark goes to the dashboard instead of "not found".
    if (!hasOwnWork(reader.role, await enabledModulesFor(reader))) redirect(home)
  }
  const recruitment = !!reader && can(reader.role, "leads:view") && (await isModuleEnabledFor(reader, "recruitment"))
  const user = await requirePage(recruitment ? "leads:view" : "bd:view")
  const membership = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
  const { settings } = await orgRenderContext(user.id, membership!.organisationId)
  const [bdModule, callsPart, invoicesPart] = await Promise.all([
    isModuleEnabledFor(user, "business-development"),
    isPartEnabledFor(user, "bd-follow-ups"),
    isPartEnabledFor(user, "bd-invoices"),
  ])
  const fullProfile = clientProfile(serverEnv) !== "recruitment"
  const callsPage = callsPart && fullProfile
  const withBd = bdModule && can(user.role, "bd:view")
  const ctx = recruitment ? await reportContext(searchParams, { money: can(user.role, "reports:view"), permission: "leads:view" }) : null
  const m = ctx?.engine
  const today = ctx?.today ?? todayIn(settings.timeZone)
  const myName = user.name.trim().toLowerCase()
  const mine = (l: { type: Parameters<typeof leadPermission>[0]; assignedTo: string | null }) =>
    can(user.role, leadPermission(l.type, "view")) && l.assignedTo?.trim().toLowerCase() === myName
  const late = m?.followUpsOverdue({ from: "2000-01-01", to: today }).filter(mine).sort(byFollowUpDate) ?? []
  const due = m?.followUpsDue({ from: today, to: today }).filter(mine).sort(byFollowUpDate) ?? []
  // Still open, and nothing planned: the longest waiting first.
  const noStep = m?.followable().filter((l) => !l.nextFollowUp && mine(l)).sort((a, b) => (a.enquiryDate < b.enquiryDate ? -1 : 1)) ?? []
  const bd = withBd ? await followUpsOverview({ today, days: DAYS, mine: true, overdue: {}, due: { todayOnly: true } }) : null
  const count = { late: late.length + (bd?.overdue ?? 0), today: due.length + (bd?.today ?? 0) }
  const canCall = can(user.role, "leads:edit")
  const canCallBd = can(user.role, "bd:assigned:write")
  // The late ones and today's are cut apart, so a long backlog never hides what was planned for today.
  const lateItems = [...late.slice(0, SHOWN).map((l) => leadItem(l, m?.currentStage(l), canCall)), ...(bd?.overdueList?.rows ?? []).map((r) => bdItem(r, canCallBd))]
  const todayItems = [...due.slice(0, SHOWN).map((l) => leadItem(l, m?.currentStage(l), canCall)), ...(bd?.dueList?.rows ?? []).map((r) => bdItem(r, canCallBd))]
  const items = [...lateItems.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, SHOWN), ...todayItems.slice(0, SHOWN)]
  const work = recruitment
    ? await organisationPageData("my-day", user, [today, myName], async (tx) => {
        const organisationId = requireCurrentOrgId()
        const vacancies = await vacanciesPageData(tx, organisationId, { view: "needs", show: SHOWN, owner: myName })
        return { vacancies, interviews: vacancies.schemaMissing ? null : await interviewsWaiting(tx, organisationId, today, addDays(today, DAYS), SHOWN, myName) }
      })
    : null
  const money = withBd && fullProfile && invoicesPart && can(user.role, "bd:finance") ? await moneyToCollect({ mine: true, limit: SHOWN }) : null
  const access = withBd ? await bdAccess(user) : null
  const enquiriesOn = !!access?.tabs.some((t) => t.href === "/dashboard/enquiries")
  const enquiries = enquiriesOn ? await enquiryPage({ assigneeId: user.id }) : null
  const allClear = !count.late && !count.today && !noStep.length && !work?.interviews?.total && !work?.vacancies.total && !money?.total && !enquiries?.total
  // Only asked for on a clear day: when the next planned call of this person is.
  let nextDate: string | undefined
  if (allClear) {
    const later = m?.followable().filter((l) => mine(l) && !!l.nextFollowUp && l.nextFollowUp > today).sort(byFollowUpDate)[0]?.nextFollowUp
    const laterBd = withBd ? (await followUpsOverview({ today, days: 3650, mine: true, due: {} })).dueList?.rows[0]?.task.scheduledDate : undefined
    nextDate = [later, laterBd].filter((d): d is string => !!d).sort()[0]
  }
  const hero = (
    <PageHero
      phoneBar
      eyebrow={formatLongDate(today)}
      title={<HeroGreeting name={user.name} timeZone={settings.timeZone} now={new Date()} />}
      subtitle="Your own work for today, the most urgent first."
    />
  )
  const callsHref = (show: "overdue" | "today") =>
    callsPage ? `/dashboard/follow-ups?show=${show}&who=me` : recruitment ? "/dashboard/candidates?scope=all&view=due" : "/dashboard/enquiries"
  if (allClear)
    return (
      <PageContainer>
        {hero}
        <div className="rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5">
          <EmptyState
            mascot="loafing-cat"
            title="All clear today"
            description={nextDate ? `Your next follow-up is on ${formatDate(nextDate)}.` : "No follow-up is planned for you yet."}
            action={
              <HoverLink href={callsPage ? "/dashboard/follow-ups" : callsHref("today")} className={buttonVariants({ variant: "outline" })}>
                See everyone&apos;s calls
              </HoverLink>
            }
          />
        </div>
      </PageContainer>
    )
  const actions = nextActions({
    overdue: count.late,
    dueToday: count.today,
    callsHref,
    lateInvoices: 0,
    unpaid: null,
    oldData: null,
  })
  if (work?.interviews?.late)
    actions.push({
      id: "interviews",
      title: `Write down ${formatInt(work.interviews.late)} interview ${work.interviews.late === 1 ? "result" : "results"}`,
      why: "The interview day has passed. Say how it went.",
      href: work.interviews.rows[0].vacancyId ? `/dashboard/vacancies?vacancy=${work.interviews.rows[0].vacancyId}` : `/dashboard/candidates?scope=all&lead=${work.interviews.rows[0].candidateId}`,
      button: "Open the first one",
      late: true,
    })
  if (work?.vacancies.total)
    actions.push({
      id: "vacancies",
      title: `Find people for ${formatInt(work.vacancies.total)} ${work.vacancies.total === 1 ? "vacancy" : "vacancies"}`,
      why: "Open jobs without a candidate in progress.",
      href: "/dashboard/vacancies?status=needs",
      button: "See vacancies",
    })
  const calls = (
    <section aria-labelledby="day-calls" className="grid min-w-0 gap-4 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5">
      <SectionHeading id="day-calls" title="My calls" description="Late ones first, then today's">
        <HoverLink href={callsPage ? "/dashboard/follow-ups" : callsHref("today")} className={LINK}>
          See all calls
        </HoverLink>
      </SectionHeading>
      {items.length ? (
        <FollowUpsLive
          counts={{
            overdue: { leads: late.length, bd: bd?.overdue ?? 0 },
            today: { leads: due.length, bd: bd?.today ?? 0 },
            week: { leads: due.length, bd: bd?.week ?? 0 },
          }}
          serverKeys={[
            ...[...late.slice(0, SHOWN), ...due.slice(0, SHOWN)].map((l) => leadFollowUpKey(l.id, l.nextFollowUp!)),
            ...[...(bd?.overdueList?.rows ?? []), ...(bd?.dueList?.rows ?? [])].map((r) => bdFollowUpKey(r.task.id)),
          ]}
          today={today}
          days={DAYS}
        >
          <DayList days={[...Map.groupBy(items, (x) => x.date)]} today={today} />
        </FollowUpsLive>
      ) : (
        <Notice icon={CircleCheckIcon}>You have no calls waiting today.</Notice>
      )}
    </section>
  )

  return (
    <PageContainer>
      {hero}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5 xl:grid-cols-4">
        <h2 className="sr-only">Figures</h2>
        <KpiCard icon={PhoneCallIcon} hue={25} label="Late calls" value={formatInt(count.late)} href={callsHref("overdue")} comparison="the day has passed" />
        <KpiCard icon={PhoneIcon} hue={195} label="Calls today" value={formatInt(count.today)} href={callsHref("today")} comparison="planned for today" />
        {recruitment && <KpiCard icon={FootprintsIcon} hue={150} label="Need a next step" value={formatInt(noStep.length)} comparison="open, no date planned" />}
        {work && !work.vacancies.schemaMissing && (
          <>
            <KpiCard
              icon={CalendarClockIcon}
              hue={250}
              label="Interviews"
              value={formatInt(work.interviews?.total ?? 0)}
              comparison={`waiting, up to ${formatDate(addDays(today, DAYS))}`}
            />
            <KpiCard
              icon={ClipboardCheckIcon}
              hue={75}
              label="Jobs without people"
              value={formatInt(work.vacancies.total)}
              comparison="your employers', nobody in progress"
            />
          </>
        )}
        {enquiries && (
          <KpiCard
            icon={MessageSquareTextIcon}
            hue={250}
            label="My enquiries"
            value={formatInt(enquiries.total)}
            href="/dashboard/enquiries"
            comparison="given to you"
          />
        )}
        {bd && (
          <KpiCard
            icon={UsersIcon}
            hue={75}
            label="Calls this week"
            value={formatInt(bd.week)}
            href={callsPage ? "/dashboard/follow-ups?show=week" : "/dashboard/enquiries"}
            comparison={`up to ${formatDate(addDays(today, DAYS))}`}
          />
        )}
      </div>
      <NextUp actions={Promise.resolve({ list: actions })} />
      {calls}
      {noStep.length > 0 && (
        <section aria-labelledby="day-steps" className="grid min-w-0 gap-3">
          <SectionHeading id="day-steps" title="Plan the next step" description="Open, with no follow-up date. The longest waiting first." />
          <BdList
            label="Plan the next step"
            rows={noStep.slice(0, SHOWN).map((l) => ({
              id: l.id,
              href: `${LEAD_PATH[l.type]}?scope=all&lead=${l.id}`,
              title: (
                <span className="inline-flex items-center gap-2">
                  <RecordAvatar name={l.name} size="sm" />
                  {l.name}
                </span>
              ),
              sub: [LEAD_TYPE_LABEL[l.type], l.jobRole].filter(Boolean).join(" · "),
              facts: [`Since ${formatDate(l.enquiryDate)}`],
              status: <span className="text-body-sm text-muted-foreground">{m?.currentStage(l)?.label}</span>,
            }))}
            empty={{ title: "Every one of yours has a date" }}
          />
        </section>
      )}
      {!!money?.total && <MoneyToCollect {...money} today={today} />}
      {!!work?.interviews?.total && (
        <section aria-labelledby="day-interviews" className="grid min-w-0 gap-3">
          <SectionHeading id="day-interviews" title="Interviews" description="Without a result yet, the earliest first" />
          <BdList
            label="Interviews"
            rows={work.interviews.rows.map((x) => ({
              id: x.id,
              href: x.vacancyId ? `/dashboard/vacancies?vacancy=${x.vacancyId}` : `/dashboard/candidates?scope=all&lead=${x.candidateId}`,
              title: (
                <span className="inline-flex items-center gap-2">
                  <RecordAvatar name={x.candidate} size="sm" />
                  {x.candidate}
                </span>
              ),
              sub: [x.title, x.employer].filter(Boolean).join(" · "),
              facts: [x.date === today ? "Today" : formatDate(x.date)],
              status: x.date < today && <OverdueBadge days={daysBetween(x.date, today)} />,
              action: x.phone && (
                <a
                  href={`tel:${x.phone.replace(/[^\d+]/g, "")}`}
                  aria-label={`Call ${x.candidate}, ${x.phone}`}
                  className={buttonVariants({ variant: "outline", size: "sm", className: "tabular-nums max-sm:h-11" })}
                >
                  <PhoneIcon />
                  {x.phone}
                </a>
              ),
            }))}
            empty={{ title: "No interviews waiting", description: "Set an interview date on a vacancy and it shows here." }}
          />
        </section>
      )}
      {!!work?.vacancies.total && (
        <section aria-labelledby="day-vacancies" className="grid min-w-0 gap-3">
          <SectionHeading id="day-vacancies" title="Jobs without people" description="Your employers' open vacancies with no candidate in progress">
            {work.vacancies.total > SHOWN && (
              <HoverLink href="/dashboard/vacancies?status=needs" className={LINK}>
                See every open job
              </HoverLink>
            )}
          </SectionHeading>
          <BdList
            label="Jobs without people"
            rows={work.vacancies.pageIds
              .flatMap((id) => work.vacancies.vacancies.find((v) => v.id === id) ?? [])
              .map((v) => ({
                id: v.id,
                href: `/dashboard/vacancies?vacancy=${v.id}`,
                title: v.title,
                sub: v.employerName,
                facts: [v.location, `Opened ${formatDate(v.openedDate)}`],
                status: (
                  <span className="text-body-sm text-muted-foreground">
                    {formatInt(v.positions)} {v.positions === 1 ? "position" : "positions"}
                  </span>
                ),
              }))}
            empty={{ title: "Every open job has people in progress" }}
          />
        </section>
      )}
      {!!enquiries?.total && access && (
        <section aria-labelledby="day-enquiries" className="grid min-w-0 gap-3">
          <SectionHeading id="day-enquiries" title="My enquiries" description="The newest first">
            {enquiries.total > SHOWN && (
              <HoverLink href="/dashboard/enquiries" className={LINK}>
                See all {formatInt(enquiries.total)}
              </HoverLink>
            )}
          </SectionHeading>
          <StepHost>
            <BdList
              label="My enquiries"
              rows={enquiries.rows.slice(0, SHOWN).map(({ enquiry: e, company, service }) => {
                const step = enquiryStep({ id: e.id, status: e.status, company: company.name }, access.can)
                return {
                  id: e.id,
                  href: `/dashboard/enquiries/${e.id}`,
                  title: company.name,
                  sub: e.description || service?.name,
                  facts: [formatDate(e.enquiryDate)],
                  status: <BdStatus status={e.status} />,
                  action: step && <StepButton step={step} size="sm" variant="secondary" />,
                }
              })}
              empty={{ title: "No enquiries are given to you yet" }}
            />
          </StepHost>
        </section>
      )}
    </PageContainer>
  )
}
