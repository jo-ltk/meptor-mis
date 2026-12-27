import { Suspense } from "react"
import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { CalendarClockIcon, CircleCheckIcon, ClipboardCheckIcon, MessageSquareTextIcon, PhoneCallIcon, PhoneIcon, UsersIcon } from "lucide-react"
import { serverEnv } from "@/config/server"
import { requireCurrentOrgId } from "@/db/rls"
import { BdList, BdStatus } from "@/components/business-development/bd-list"
import { StepButton, StepHost } from "@/components/business-development/steps"
import { KpiCard } from "@/components/dashboard/kpi-card"
import { NextUp } from "@/components/dashboard/pulse"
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
import { enquiryPage, followUpsOverview } from "@/lib/business-development/service"
import { clientProfile } from "@/lib/client-profile"
import { nextActions } from "@/lib/dashboard/pulse"
import { addDays, daysBetween, formatDate, formatLongDate, today as todayIn } from "@/lib/dates"
import { bdFollowUpKey, leadFollowUpKey } from "@/lib/follow-up-figures"
import { formatInt } from "@/lib/format"
import { isModuleEnabledFor, isPartEnabledFor } from "@/lib/modules/access"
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
 * The start page of a Recruiter and an Employee, who have no Dashboard: what to do today, from the lists they may open anyway. The figures
 * are the ones of Follow-ups, Vacancies and Enquiries, read the same way.
 */
async function Content({ searchParams }: Props) {
  const reader = await getCurrentUser()
  if (reader) {
    const home = await homePathFor(reader)
    if (home !== PATH) redirect(home ?? NO_ACCESS_PATH)
  }
  const leads = !!reader && can(reader.role, "leads:view")
  const user = await requirePage(leads ? "leads:view" : "bd:view")
  const membership = await resolveActiveOrganisationForRender(user.id, user.activeOrganisationId ?? null)
  const { settings } = await orgRenderContext(user.id, membership!.organisationId)
  const [recruitment, bdModule, callsPart] = await Promise.all([
    isModuleEnabledFor(user, "recruitment"),
    isModuleEnabledFor(user, "business-development"),
    isPartEnabledFor(user, "bd-follow-ups"),
  ])
  const callsPage = callsPart && clientProfile(serverEnv) !== "recruitment"
  const withBd = bdModule && can(user.role, "bd:view")
  const ctx = leads ? await reportContext(searchParams, { money: false, permission: "leads:view" }) : null
  const m = ctx?.engine
  const today = ctx?.today ?? todayIn(settings.timeZone)
  const seen = (l: { type: Parameters<typeof leadPermission>[0] }) => can(user.role, leadPermission(l.type, "view"))
  const late = m?.followUpsOverdue({ from: "2000-01-01", to: today }).filter(seen).sort(byFollowUpDate) ?? []
  const due = m?.followUpsDue({ from: today, to: today }).filter(seen).sort(byFollowUpDate) ?? []
  const bd = withBd ? await followUpsOverview({ today, days: DAYS, overdue: {}, due: { todayOnly: true } }) : null
  const count = { late: late.length + (bd?.overdue ?? 0), today: due.length + (bd?.today ?? 0) }
  const items = [
    ...[...late, ...due].slice(0, SHOWN).map((l) => leadItem(l, m?.currentStage(l), can(user.role, "leads:edit"))),
    ...[...(bd?.overdueList?.rows ?? []), ...(bd?.dueList?.rows ?? [])].slice(0, SHOWN).map((r) => bdItem(r, can(user.role, "bd:assigned:write"))),
  ]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(0, SHOWN)
  const work =
    leads && recruitment
      ? await organisationPageData("my-day", user, [today], async (tx) => {
          const organisationId = requireCurrentOrgId()
          const vacancies = await vacanciesPageData(tx, organisationId, { view: "needs", show: SHOWN })
          return { vacancies, interviews: vacancies.schemaMissing ? null : await interviewsWaiting(tx, organisationId, today, addDays(today, DAYS), SHOWN) }
        })
      : null
  const access = withBd ? await bdAccess(user) : null
  const enquiriesOn = !!access?.tabs.some((t) => t.href === "/dashboard/enquiries")
  const enquiries = enquiriesOn ? await enquiryPage({}) : null
  const callsHref = (show: "overdue" | "today") =>
    callsPage ? `/dashboard/follow-ups?show=${show}` : leads ? "/dashboard/candidates?scope=all&view=due" : "/dashboard/enquiries"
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
      <SectionHeading id="day-calls" title="Call first" description="The longest waiting on top">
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
            ...[...late, ...due].slice(0, SHOWN).map((l) => leadFollowUpKey(l.id, l.nextFollowUp!)),
            ...[...(bd?.overdueList?.rows ?? []), ...(bd?.dueList?.rows ?? [])].map((r) => bdFollowUpKey(r.task.id)),
          ]}
          today={today}
          days={DAYS}
        >
          <DayList days={[...Map.groupBy(items, (x) => x.date)]} today={today} />
        </FollowUpsLive>
      ) : (
        <Notice icon={CircleCheckIcon}>No calls are waiting today.</Notice>
      )}
    </section>
  )

  return (
    <PageContainer>
      <PageHero
        phoneBar
        eyebrow={formatLongDate(today)}
        title={<HeroGreeting name={user.name} timeZone={settings.timeZone} now={new Date()} />}
        subtitle="What to do today, the most urgent first."
      />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:gap-5 xl:grid-cols-4">
        <h2 className="sr-only">Figures</h2>
        <KpiCard icon={PhoneCallIcon} hue={25} label="Late calls" value={formatInt(count.late)} href={callsHref("overdue")} comparison="the day has passed" />
        <KpiCard icon={PhoneIcon} hue={195} label="Calls today" value={formatInt(count.today)} href={callsHref("today")} comparison="planned for today" />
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
              href="/dashboard/vacancies?status=needs"
              comparison="open, nobody in progress"
            />
          </>
        )}
        {enquiries && (
          <KpiCard
            icon={MessageSquareTextIcon}
            hue={250}
            label={user.role === "employee" ? "My enquiries" : "Enquiries"}
            value={formatInt(enquiries.total)}
            href="/dashboard/enquiries"
            comparison={user.role === "employee" ? "given to you" : "in Business Development"}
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
      {work?.interviews && (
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
      {work && !work.vacancies.schemaMissing && (
        <section aria-labelledby="day-vacancies" className="grid min-w-0 gap-3">
          <SectionHeading id="day-vacancies" title="Jobs without people" description="Open vacancies with no candidate in progress">
            {work.vacancies.total > SHOWN && (
              <HoverLink href="/dashboard/vacancies?status=needs" className={LINK}>
                See all {formatInt(work.vacancies.total)}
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
      {enquiries && access && (
        <section aria-labelledby="day-enquiries" className="grid min-w-0 gap-3">
          <SectionHeading id="day-enquiries" title={user.role === "employee" ? "My enquiries" : "Newest enquiries"} description="The newest first">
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
              empty={{ title: "No enquiries are given to you yet", description: "Your manager gives you an enquiry, and it shows here." }}
            />
          </StepHost>
        </section>
      )}
    </PageContainer>
  )
}
