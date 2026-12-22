import { formatDate, formatDateTime } from "@/lib/dates"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdCursorPager, BdError, BdPage, BdSaved, money, str, tableClass } from "@/components/business-development/shared"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { assignableEmployees, workDetail, workHistory } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { LiveWorkStatus, WorkStatusProvider } from "./live-status"
import { CreateInvoiceForm, WorkNoteForm, WorkOrderEditForm, WorkStatusForm } from "./work-forms"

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
  const item = await workDetail(id)
  if (!item) notFound()
  const [employees, history] = await Promise.all([assignableEmployees(), workHistory(id, str(sp.hcursor) || undefined)])
  const w = item.work,
    closed = ["Completed", "Cancelled"].includes(w.status)
  const canUpdate = can(user.role, "bd:assigned:write") && !closed
  const canInvoice = can(user.role, "bd:finance") && !["Not Started", "Cancelled"].includes(w.status)
  const invoiced = item.invoices.reduce((s, i) => s + i.amountMinor, 0),
    remaining = w.agreedAmountMinor - invoiced
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
  return (
    <WorkStatusProvider status={w.status}>
    <BdPage
      title={w.orderNumber}
      subtitle={
        <>
          {item.company.name} · <LiveWorkStatus />
        </>
      }
    >
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      <div className="flex flex-wrap gap-3">
        <Link className="text-primary hover:underline" href="/dashboard/work">
          ← Work orders
        </Link>
        <Link className="text-primary hover:underline" href={`/dashboard/enquiries/${w.enquiryId}`}>
          Enquiry timeline
        </Link>
        <Link className="text-primary hover:underline" href={`/dashboard/quotations/${w.quotationId}`}>
          {`Quotation ${item.quote.quoteNumber}`}
        </Link>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="grid content-start gap-4">
          <BdCard title="Work details">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">Company</dt>
                <dd>{item.company.name}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Assignee</dt>
                <dd>{employees.find((x) => x.id === w.assigneeId)?.name ?? (w.assigneeId ? "Inactive user" : "Unassigned")}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Agreed amount</dt>
                <dd>{money(w.agreedAmountMinor, w.currency)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Invoiced / remaining</dt>
                <dd>
                  {money(invoiced, w.currency)} / {money(remaining, w.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Start</dt>
                <dd>{formatDate(w.startDate)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Expected end</dt>
                <dd>{formatDate(w.expectedEndDate)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Actual end</dt>
                <dd>{formatDate(w.actualEndDate)}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Description</dt>
                <dd className="whitespace-pre-wrap">{w.description ?? "—"}</dd>
              </div>
            </dl>
            {canUpdate && <WorkStatusForm id={id} status={w.status} today={today} />}
          </BdCard>
          <BdCard title="Progress and history">
            {canUpdate && <WorkNoteForm id={id} />}
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Status</th>
                    <th>By</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {history.rows.map(({ h, actor }) => (
                    <tr key={h.id}>
                      <td className="whitespace-nowrap">{formatDateTime(h.changedAt)}</td>
                      <td>
                        {h.fromStatus && h.fromStatus !== h.toStatus ? `${h.fromStatus} → ` : ""}
                        {h.toStatus}
                      </td>
                      <td>{actor ?? "—"}</td>
                      <td>{h.note ?? (h.fromStatus ? "—" : "Created when the quotation was accepted")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <BdCursorPager
              shown={history.rows.length}
              prevCursor={history.prevCursor}
              nextCursor={history.nextCursor}
              params={sp}
              path={`/dashboard/work/${id}`}
              cursorParam="hcursor"
            />
          </BdCard>
          {can(user.role, "bd:manage") && (
            <BdCard title="Edit work order">
              <details>
                <summary className="cursor-pointer text-sm font-medium text-primary">Assignment and schedule</summary>
                <WorkOrderEditForm work={w} employees={employees} />
              </details>
            </BdCard>
          )}
        </div>
        <BdCard title="Invoices">
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Date</th>
                  <th>Due</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {item.invoices.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link className="text-primary hover:underline" href={`/dashboard/invoices/${i.id}`}>
                        {i.invoiceNumber}
                      </Link>
                    </td>
                    <td>{formatDate(i.invoiceDate)}</td>
                    <td>{formatDate(i.dueDate)}</td>
                    <td>{money(i.amountMinor, i.currency)}</td>
                  </tr>
                ))}
                {!item.invoices.length && (
                  <tr>
                    <td colSpan={4} className="py-5 text-center text-muted-foreground">
                      No invoices yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {canInvoice && remaining > 0 && (
            <>
              <h3 className="mt-4 text-sm font-semibold">Create invoice</h3>
              <CreateInvoiceForm workOrderId={id} today={today} remaining={money(remaining, w.currency)} currency={w.currency} />
            </>
          )}
          {!canInvoice && remaining > 0 && (
            <p className="mt-4 text-sm text-muted-foreground">
              {w.status === "Not Started"
                ? "To create an invoice, first set the work order status to In Progress above."
                : "Creating an invoice needs the finance role. Ask an administrator or finance user."}
            </p>
          )}
          {canInvoice && remaining <= 0 && <p className="mt-4 text-sm text-muted-foreground">The full agreed amount has been invoiced.</p>}
        </BdCard>
      </div>
      {(can(user.role, "records:archive") || item.archive.archivedAt) && (
        <BdCard title="Archive">
          <BdArchiveAction
            kind="workOrder"
            id={id}
            title={`Archive work order ${w.orderNumber}?`}
            description="This archives the work order AND its invoices. They leave every list, total and report. Nothing is deleted — history and the audit trail are kept."
            schemaReady={item.archive.schemaReady}
            archivedAt={item.archive.archivedAt}
            archiveReason={item.archive.archiveReason}
          />
        </BdCard>
      )}
    </BdPage>
    </WorkStatusProvider>
  )
}
