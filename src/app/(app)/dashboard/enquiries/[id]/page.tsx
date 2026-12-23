import { formatDate, formatDateTime } from "@/lib/dates"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import {
  BdArchivedNotice,
  BdCard,
  BdCursorPager,
  BdError,
  BdLink,
  BdPage,
  BdSaved,
  ChangeList,
  CreatedRow,
  money,
  str,
  tableClass,
} from "@/components/business-development/shared"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { enquiryDetailPageData } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { organisationPageData } from "@/lib/organisation-context"
import { CompleteTaskForm, CreateQuotationForm, EditEnquiryForm, FollowUpForm, ReopenEnquiryForm } from "./enquiry-forms"

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
const dateInKochi = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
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
  // One BD context for detail + assignees + history; settings keep their own org context beside it.
  const [pageData, settings] = await Promise.all([
    enquiryDetailPageData(id, str(sp.hcursor) || undefined),
    organisationPageData("app-settings", user, [], () => getSettings()),
  ])
  if (!pageData) notFound()
  const { detail, employees, history } = pageData
  const e = detail.enquiry
  const closed = ["Closed - No Response", "Not Interested"].includes(e.status)
  const today = dateInKochi()
  const staff = can(user.role, "bd:manage"),
    writer = can(user.role, "bd:assigned:write")
  return (
    <BdPage title={detail.company.name} subtitle={`Enquiry · ${formatDate(e.enquiryDate)} · ${e.status}`}>
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      <BdArchivedNotice archivedAt={detail.archive.archivedAt} label="enquiry" />
      <div className="flex flex-wrap gap-3">
        <BdLink href="/dashboard/enquiries">← Enquiries</BdLink>
        <BdLink href={`/dashboard/companies/${detail.company.id}`}>Company profile</BdLink>
        <BdLink href="/dashboard/quotations">Quotations</BdLink>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <div className="grid content-start gap-4">
          <BdCard title="Enquiry details">
            <dl className="grid gap-3 sm:grid-cols-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Description</dt>
                <dd className="whitespace-pre-wrap">{e.description}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Contact</dt>
                <dd>{e.contact ?? detail.company.contact ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Phone / email</dt>
                <dd>
                  {e.phone ?? detail.company.phone ?? "—"}
                  <br />
                  {e.email ?? detail.company.email ?? ""}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Priority</dt>
                <dd className="capitalize">{e.priority}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Assignee</dt>
                <dd>{employees.find((x) => x.id === e.assigneeId)?.name ?? (e.assigneeId ? "Inactive user" : "Unassigned")}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Source / service</dt>
                <dd>
                  {detail.sources.find((x) => x.id === e.leadSourceId)?.name ?? "—"} /{" "}
                  {detail.services.find((x) => x.id === e.serviceTypeId)?.name ?? "—"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Notes</dt>
                <dd className="whitespace-pre-wrap">{e.notes ?? "—"}</dd>
              </div>
            </dl>
          </BdCard>
          <BdCard title="Follow-up timeline">
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Attempt</th>
                    <th>Scheduled</th>
                    <th>Actual</th>
                    <th>Outcome</th>
                    <th>Next action / notes</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.followUps.map((f) => (
                    <tr key={f.id}>
                      <td>{f.attemptNumber}</td>
                      <td>{formatDate(f.scheduledDate)}</td>
                      <td>{formatDate(f.actualDate)}</td>
                      <td>{f.outcome}</td>
                      <td>{[f.nextAction, f.notes].filter(Boolean).join(" · ") || "—"}</td>
                    </tr>
                  ))}
                  {!detail.followUps.length && (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-muted-foreground">
                        No attempts recorded.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <h3 className="mt-5 font-medium">Scheduled next actions</h3>
            <div className="mt-2 grid gap-3">
              {detail.tasks
                .filter((t) => t.status === "Pending")
                .map((task) => (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3" key={task.id}>
                    <div>
                      <strong className={task.scheduledDate < today ? "text-destructive" : ""}>
                        {formatDate(task.scheduledDate)}
                        {task.scheduledDate < today ? " · overdue" : task.scheduledDate === today ? " · due today" : ""}
                      </strong>
                      <div className="text-sm text-muted-foreground">{task.nextAction}</div>
                    </div>
                    {writer && !closed && !detail.archive.archivedAt && <CompleteTaskForm enquiryId={id} taskId={task.id} today={today} />}
                  </div>
                ))}
              {!detail.tasks.some((t) => t.status === "Pending") && <p className="text-sm text-muted-foreground">No pending follow-ups.</p>}
            </div>
          </BdCard>
          <BdCard title="Quotations and work">
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Quote</th>
                    <th>Date</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th>Work</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.quotes.map((q) => {
                    const w = detail.work.find((x) => x.quotationId === q.id)
                    return (
                      <tr key={q.id}>
                        <td>
                          <Link href={`/dashboard/quotations/${q.id}`} className="text-primary hover:underline">
                            {q.quoteNumber}
                          </Link>
                        </td>
                        <td>{formatDate(q.quoteDate)}</td>
                        <td>{money(q.amountMinor, q.currency)}</td>
                        <td>{q.status}</td>
                        <td>
                          {w ? (
                            <Link className="text-primary hover:underline" href={`/dashboard/work/${w.id}`}>
                              {w.orderNumber}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {!detail.quotes.length && (
                    <tr>
                      <td colSpan={5} className="py-5 text-center text-muted-foreground">
                        No quotations yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </BdCard>
          <BdCard title="Change history">
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>By</th>
                    <th>Changes</th>
                  </tr>
                </thead>
                <tbody>
                  {history.rows.map(({ h, actor }) => (
                    <tr key={h.id}>
                      <td className="whitespace-nowrap">{formatDateTime(h.changedAt)}</td>
                      <td>{actor ?? "—"}</td>
                      <td>
                        <ChangeList changes={h.changes} />
                      </td>
                    </tr>
                  ))}
                  {!history.nextCursor && <CreatedRow at={e.createdAt} by={e.createdByName} />}
                </tbody>
              </table>
            </div>
            <BdCursorPager
              total={history.total + 1}
              shown={history.rows.length + (history.nextCursor ? 0 : 1)}
              prevCursor={history.prevCursor}
              nextCursor={history.nextCursor}
              params={sp}
              path={`/dashboard/enquiries/${id}`}
              cursorParam="hcursor"
            />
          </BdCard>
        </div>
        <div className="grid content-start gap-4">
          {writer && !closed && !detail.archive.archivedAt && (
            <BdCard title="Record follow-up">
              <FollowUpForm enquiryId={id} today={today} />
            </BdCard>
          )}
          {staff && !closed && !detail.archive.archivedAt && (
            <BdCard title="Create quotation">
              <CreateQuotationForm
                enquiryId={id}
                today={today}
                services={detail.services}
                currency={settings.baseCurrency}
                currencies={settings.currencies}
                description={e.description ?? ""}
              />
            </BdCard>
          )}
          {writer && !detail.archive.archivedAt && (staff || e.assigneeId === user.id) && (
            <BdCard title="Edit enquiry">
              <details>
                <summary className="cursor-pointer text-sm font-medium text-primary">
                  {staff ? "Edit, reassign or change status" : "Update notes and priority"}
                </summary>
                <EditEnquiryForm enquiry={e} staff={staff} employees={employees} sources={detail.sources} services={detail.services} />
              </details>
            </BdCard>
          )}
          {closed && !detail.archive.archivedAt && can(user.role, "bd:reopen") && (
            <BdCard title="Reopen enquiry">
              <ReopenEnquiryForm enquiryId={id} />
            </BdCard>
          )}
        </div>
      </div>
      {(can(user.role, "records:archive") || detail.archive.archivedAt) && (
        <BdCard title="Archive">
          <BdArchiveAction
            kind="enquiry"
            id={id}
            title={`Archive this enquiry?`}
            description="This archives the enquiry AND its quotations, work orders and their invoices. They leave every list, total and report. Company payments stay (they may cover other work), but allocations to the archived invoices stop counting. Nothing is deleted."
            schemaReady={detail.archive.schemaReady}
            archivedAt={detail.archive.archivedAt}
            archiveReason={detail.archive.archiveReason}
          />
        </BdCard>
      )}
    </BdPage>
  )
}
