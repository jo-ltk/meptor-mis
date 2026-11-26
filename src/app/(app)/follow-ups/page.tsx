import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { CircleCheckIcon } from "lucide-react"
import { LEAD_PATH } from "@/lib/assistant/links"
import { DataFreshness } from "@/components/data-freshness"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Badge } from "@/components/sdk/badge"
import { Notice, SectionHeading } from "@/components/sdk/surface"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/sdk/table"
import { addDays, daysBetween, formatDate } from "@/lib/dates"
import { LEAD_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/domain"
import { formatInt } from "@/lib/format"
import { reportContext } from "@/lib/page-context"
import type { SearchParams } from "@/lib/period"
import type { RLead } from "@/lib/reporting/engine"

export const metadata: Metadata = { title: "Follow-ups" }

const SHOWN = 200
const DUE_DAYS = 7

export default function FollowUpsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<PageSkeleton cards={2} charts={0} />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

/** Leads whose next follow-up date has passed or is coming up, across candidate, employer and HR service leads (latest imported data). */
async function Content({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await reportContext(searchParams)
  const m = ctx.engine
  const byDate = (a: RLead, b: RLead) => (a.nextFollowUp! < b.nextFollowUp! ? -1 : a.nextFollowUp! > b.nextFollowUp! ? 1 : a.id < b.id ? -1 : 1)
  const overdue = m.followUpsOverdue({ from: "2000-01-01", to: ctx.today }).sort(byDate)
  const upcoming = m.followUpsDue({ from: ctx.today, to: addDays(ctx.today, DUE_DAYS) }).sort(byDate)

  const rows = (list: RLead[], late: boolean) => (
    <Table>
      <THead>
        <Tr>
          <Th>Lead</Th>
          <Th>Type</Th>
          <Th>Source</Th>
          <Th>Stage</Th>
          <Th>Follow-up date</Th>
        </Tr>
      </THead>
      <TBody>
        {list.slice(0, SHOWN).map((l) => (
          <Tr key={l.id}>
            <Td>
              <Link href={`${LEAD_PATH[l.type]}?scope=all&lead=${l.id}`} className="font-medium hover:underline">
                {l.name}
              </Link>
            </Td>
            <Td>{LEAD_TYPE_LABEL[l.type]}</Td>
            <Td>{l.sourceName ?? PLATFORM_LABEL[l.platform]}</Td>
            <Td>
              <Badge variant="outline">{m.currentStage(l)?.label ?? "?"}</Badge>
            </Td>
            <Td>
              {formatDate(l.nextFollowUp)}
              {late && <span className="ml-2 text-caption text-destructive">{formatInt(daysBetween(l.nextFollowUp!, ctx.today))} days overdue</span>}
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  )

  return (
    <PageContainer>
      <PageHero
        eyebrow="Needs attention"
        title="Follow-ups"
        subtitle="Open leads whose next follow-up date has passed or is coming up"
        chips={<DataFreshness imports={ctx.imports} today={ctx.today} />}
      />
      {!overdue.length && !upcoming.length ? (
        <Notice icon={CircleCheckIcon}>No follow-ups are overdue or due in the next {DUE_DAYS} days.</Notice>
      ) : (
        <>
          <section aria-labelledby="fu-overdue" className="flex flex-col gap-3">
            <SectionHeading id="fu-overdue" title={`Overdue (${formatInt(overdue.length)})`} description="The follow-up date is before today, oldest first" />
            {overdue.length ? rows(overdue, true) : <Notice icon={CircleCheckIcon}>Nothing is overdue.</Notice>}
            {overdue.length > SHOWN && <p className="text-caption text-muted-foreground">Showing the oldest {SHOWN} of {formatInt(overdue.length)}.</p>}
          </section>
          <section aria-labelledby="fu-upcoming" className="flex flex-col gap-3">
            <SectionHeading id="fu-upcoming" title={`Due in the next ${DUE_DAYS} days (${formatInt(upcoming.length)})`} description="Today up to and including the seventh day from now" />
            {upcoming.length ? rows(upcoming, false) : <Notice icon={CircleCheckIcon}>Nothing is due in the next {DUE_DAYS} days.</Notice>}
          </section>
        </>
      )}
    </PageContainer>
  )
}
