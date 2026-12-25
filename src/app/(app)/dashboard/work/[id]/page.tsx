import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { PencilIcon, PlusIcon } from "lucide-react"
import { DealTrack } from "@/components/business-development/deal-track"
import { PopupButton } from "@/components/business-development/popup"
import { BdPage } from "@/components/business-development/bd-page"
import { BdArchivedNotice, BdArchiveSection, BdCard, BdCursorPager, BdFacts, BdLink, BdSaved, BdTable, money, str } from "@/components/business-development/shared"
import { bdAccess } from "@/lib/business-development/access"
import { workStep, type Step } from "@/lib/business-development/next-step"
import { assignableEmployees, dealTrack, workDetail, workHistory } from "@/lib/business-development/service"
import { formatDate, formatDateTime } from "@/lib/dates"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { WorkNoteForm, WorkOrderEditForm, WorkStatusForm } from "./work-forms"

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Work order" }
export default function WorkDetailPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ params, searchParams }: Props) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, requireAreaPage("bd-work-orders", "bd:view")])
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [access, item] = await Promise.all([bdAccess(user), workDetail(id)])
  if (!item) notFound()
  const w = item.work
  const [employees, history, track] = await Promise.all([
    assignableEmployees(),
    workHistory(id, str(sp.hcursor) || undefined),
    dealTrack(w.enquiryId),
  ])
  const active = !item.archive.archivedAt,
    canUpdate = active && access.can.write && !["Completed", "Cancelled"].includes(w.status)
  const invoiced = item.invoices.reduce((s, i) => s + i.amountMinor, 0),
    remaining = w.agreedAmountMinor - invoiced
  const own = workStep({ id, status: w.status, number: w.orderNumber, remainingMinor: remaining }, access.can)
  // An advance or a part can be invoiced before the work is finished.
  const early: Step | null =
    access.can.finance && remaining > 0 && ["Not Started", "In Progress", "On Hold"].includes(w.status)
      ? { kind: "invoice", workId: id, name: w.orderNumber, start: w.status === "Not Started" }
      : null
  return (
    <BdPage
      title={w.orderNumber}
      subtitle={`${item.company.name} · ${w.status}`}
      access={access}
      section="/dashboard/work"
      payFrom={active ? { id: item.company.id, name: item.company.name } : null}
    >
      <BdSaved saved={sp.saved} />
      <BdArchivedNotice archivedAt={item.archive.archivedAt} label="work order" />
      <DealTrack track={track} here="work" can={access.can} step={active ? (own ?? undefined) : null} also={own && early} />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <BdCard
          title="The job"
          action={
            <div className="flex gap-2">
              {canUpdate && (
                <PopupButton label="Change status" buttonSize="sm" title="Change status" description={w.orderNumber} size="sm" stay="Status saved.">
                  <WorkStatusForm id={id} status={w.status} />
                </PopupButton>
              )}
              {active && can(user.role, "bd:manage") && (
                <PopupButton label="Edit" icon={<PencilIcon />} buttonSize="sm" title="Who does it, and when" description={w.orderNumber}>
                  <WorkOrderEditForm work={w} employees={employees} />
                </PopupButton>
              )}
            </div>
          }
        >
          <BdFacts
            items={[
              ["Agreed amount", money(w.agreedAmountMinor, w.currency)],
              ["Invoiced", money(invoiced, w.currency)],
              ["Still to invoice", money(remaining, w.currency)],
              ["Done by", employees.find((x) => x.id === w.assigneeId)?.name ?? (w.assigneeId ? "Inactive user" : "Unassigned")],
              ["Start", w.startDate && formatDate(w.startDate)],
              w.actualEndDate ? ["Finished", formatDate(w.actualEndDate)] : ["Finish by", w.expectedEndDate && formatDate(w.expectedEndDate)],
              ["Description", w.description, true],
            ]}
          />
          <div className="mt-4 border-t border-border pt-3">
            <BdLink href={`/dashboard/companies/${item.company.id}`}>Open {item.company.name}</BdLink>
          </div>
        </BdCard>
        <div className="grid gap-4">
          <BdCard title="Invoices">
            <BdTable
              head={["Invoice", "Date", "Pay by", "Amount"]}
              right={1}
              empty="No invoices yet."
              rows={item.invoices.map((i) => ({
                id: i.id,
                cells: [
                  <Link key="i" className="text-primary hover:underline" href={`/dashboard/invoices/${i.id}`}>
                    {i.invoiceNumber}
                  </Link>,
                  formatDate(i.invoiceDate),
                  formatDate(i.dueDate),
                  money(i.amountMinor, i.currency),
                ],
              }))}
            />
          </BdCard>
          <BdCard
            title="Progress"
            action={
              canUpdate && (
                <PopupButton label="Add note" icon={<PlusIcon />} buttonSize="sm" title="Add a note" description={w.orderNumber} size="sm" stay="Note added.">
                  <WorkNoteForm id={id} />
                </PopupButton>
              )
            }
          >
            <BdTable
              head={["When", "Status", "By", "Note"]}
              rows={history.rows.map(({ h, actor }) => ({
                id: h.id,
                cells: [
                  formatDateTime(h.changedAt),
                  h.fromStatus && h.fromStatus !== h.toStatus ? `${h.fromStatus} → ${h.toStatus}` : h.toStatus,
                  actor ?? "—",
                  h.note ?? (h.fromStatus ? "—" : "Created when the quotation was accepted"),
                ],
              }))}
            />
            <BdCursorPager
              total={history.total}
              shown={history.rows.length}
              prevCursor={history.prevCursor}
              nextCursor={history.nextCursor}
              params={sp}
              path={`/dashboard/work/${id}`}
              cursorParam="hcursor"
            />
          </BdCard>
        </div>
      </div>
      <BdArchiveSection
        allowed={access.archive}
        archive={item.archive}
        kind="workOrder"
        id={id}
        title={`Archive work order ${w.orderNumber}?`}
        description="This archives the work order AND its invoices. They leave every list, total and report. Nothing is deleted — history and the audit trail are kept."
      />
    </BdPage>
  )
}
