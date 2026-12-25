import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { connection } from "next/server"
import { PencilIcon } from "lucide-react"
import { BdStatus } from "@/components/business-development/bd-list"
import { DealTrack } from "@/components/business-development/deal-track"
import { PopupButton } from "@/components/business-development/popup"
import { BdPage } from "@/components/business-development/bd-page"
import { BdArchivedNotice, BdArchiveSection, BdCard, BdChanges, BdCursorPager, BdFacts, BdLink, BdSaved, BdTable, money, str } from "@/components/business-development/shared"
import { StepButton } from "@/components/business-development/steps"
import { Disclosure } from "@/components/sdk/disclosure"
import { bdAccess } from "@/lib/business-development/access"
import { dealStep, ENQUIRY_CLOSED, type Step } from "@/lib/business-development/next-step"
import { dealTrack, enquiryDetailPageData } from "@/lib/business-development/service"
import { formatDate, today } from "@/lib/dates"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { EditEnquiryForm, ReopenEnquiryForm } from "./enquiry-forms"

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Enquiry" }

export default function EnquiryPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ params, searchParams }: Props) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, requireAreaPage("bd-enquiries", "bd:view")])
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  // One BD context for detail + assignees + history.
  const [access, pageData, track] = await Promise.all([bdAccess(user), enquiryDetailPageData(id, str(sp.hcursor) || undefined), dealTrack(id)])
  if (!pageData) notFound()
  const { detail, employees, history } = pageData
  const e = detail.enquiry,
    company = detail.company,
    active = !detail.archive.archivedAt,
    closed = ENQUIRY_CLOSED.includes(e.status),
    staff = can(user.role, "bd:manage"),
    writer = active && can(user.role, "bd:assigned:write")
  await connection()
  const day = today()
  const pending = detail.tasks.filter((t) => t.status === "Pending")
  const call: Step | null = writer && !closed ? { kind: "call", enquiryId: id, name: company.name } : null
  const next = track && active ? dealStep(track, access.can) : null
  return (
    <BdPage
      title={company.name}
      subtitle={`Enquiry · ${formatDate(e.enquiryDate)} · ${e.status}`}
      access={access}
      section="/dashboard/enquiries"
      payFrom={active ? { id: company.id, name: company.name } : null}
    >
      <BdSaved saved={sp.saved} />
      <BdArchivedNotice archivedAt={detail.archive.archivedAt} label="enquiry" />
      <DealTrack track={track} here="enquiry" can={access.can} step={active ? (next ?? call ?? undefined) : null} also={next && call} />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <BdCard
          title="What they need"
          action={
            <div className="flex gap-2">
              {closed && active && can(user.role, "bd:reopen") && (
                <PopupButton label="Reopen" buttonSize="sm" title="Reopen enquiry" description={company.name} size="sm" stay="Enquiry reopened.">
                  <ReopenEnquiryForm enquiryId={id} />
                </PopupButton>
              )}
              {writer && (staff || e.assigneeId === user.id) && (
                <PopupButton label="Edit" icon={<PencilIcon />} buttonSize="sm" title="Edit enquiry" description={company.name}>
                  <EditEnquiryForm enquiry={e} staff={staff} employees={employees} sources={detail.sources} services={detail.services} />
                </PopupButton>
              )}
            </div>
          }
        >
          <p className="mb-4 text-base whitespace-pre-wrap">{e.description}</p>
          <BdFacts
            items={[
              ["Contact", e.contact ?? company.contact],
              ["Phone", e.phone ?? company.phone],
              ["Email", e.email ?? company.email],
              ["Handled by", employees.find((x) => x.id === e.assigneeId)?.name ?? (e.assigneeId ? "Inactive user" : "Unassigned")],
              ["Service", detail.services.find((x) => x.id === e.serviceTypeId)?.name],
              ["Found us through", detail.sources.find((x) => x.id === e.leadSourceId)?.name],
              ["Priority", <span key="p" className="capitalize">{e.priority}</span>],
              ...(e.notes ? [["Notes", e.notes, true] as const] : []),
            ]}
          />
          <div className="mt-4 border-t border-border pt-3">
            <BdLink href={`/dashboard/companies/${company.id}`}>Open {company.name}</BdLink>
          </div>
        </BdCard>
        <BdCard title="Calls" action={call && <StepButton step={call} size="sm" variant="outline" />}>
          {pending.length > 0 && (
            <ul aria-label="Planned calls" className="mb-4 grid gap-2">
              {pending.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{t.nextAction || "Call back"}</p>
                    <p className={t.scheduledDate < day ? "text-body-sm font-medium text-destructive" : "text-body-sm text-muted-foreground"}>
                      {formatDate(t.scheduledDate)}
                      {t.scheduledDate < day ? " · overdue" : t.scheduledDate === day ? " · due today" : ""}
                    </p>
                  </div>
                  {call && <StepButton step={{ ...call, taskId: t.id, todo: t.nextAction ?? undefined }} size="sm" variant="secondary" />}
                </li>
              ))}
            </ul>
          )}
          <BdTable
            head={["No.", "Called", "What happened", "Notes"]}
            empty="No calls yet."
            rows={detail.followUps.map((f) => ({
              id: f.id,
              cells: [
                f.attemptNumber,
                <span key="d" className="whitespace-nowrap">
                  {formatDate(f.actualDate)}
                  {f.scheduledDate && f.scheduledDate !== f.actualDate && (
                    <small className="block text-muted-foreground">Planned {formatDate(f.scheduledDate)}</small>
                  )}
                </span>,
                f.outcome,
                [f.nextAction, f.notes].filter(Boolean).join(" · ") || "—",
              ],
            }))}
          />
        </BdCard>
      </div>
      {detail.quotes.length > 0 && (
        <BdCard title="Quotations">
          <BdTable
            head={["Quotation", "Date", "Status", "Work", "Total"]}
            right={1}
            rows={detail.quotes.map((q) => {
              const w = detail.work.find((x) => x.quotationId === q.id)
              return {
                id: q.id,
                cells: [
                  <Link key="q" href={`/dashboard/quotations/${q.id}`} className="text-primary hover:underline">
                    {q.quoteNumber}
                  </Link>,
                  formatDate(q.quoteDate),
                  <BdStatus key="s" status={q.status} />,
                  w ? (
                    <Link key="w" className="text-primary hover:underline" href={`/dashboard/work/${w.id}`}>
                      {w.orderNumber}
                    </Link>
                  ) : (
                    "—"
                  ),
                  money(q.amountMinor, q.currency),
                ],
              }
            })}
          />
        </BdCard>
      )}
      <Disclosure title="Change history" summary="Who changed what, and when" defaultOpen={!!str(sp.hcursor)}>
        <BdChanges rows={history.rows} created={history.nextCursor ? null : { at: e.createdAt, by: e.createdByName }} />
        <BdCursorPager
          total={history.total + 1}
          shown={history.rows.length + (history.nextCursor ? 0 : 1)}
          prevCursor={history.prevCursor}
          nextCursor={history.nextCursor}
          params={sp}
          path={`/dashboard/enquiries/${id}`}
          cursorParam="hcursor"
        />
      </Disclosure>
      <BdArchiveSection
        allowed={access.archive}
        archive={detail.archive}
        kind="enquiry"
        id={id}
        title="Archive this enquiry?"
        description="This archives the enquiry AND its quotations, work orders and their invoices. They leave every list, total and report. Company payments stay (they may cover other work), but allocations to the archived invoices stop counting. Nothing is deleted."
      />
    </BdPage>
  )
}
