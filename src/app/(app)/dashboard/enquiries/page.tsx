import { formatDate } from "@/lib/dates"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { AppDropdown } from "@/components/ui/app-dropdown"
import Link from "next/link"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { Badge } from "@/components/ui/badge"
import {
  BdCard,
  BdPage,
  BdCursorPager,
  buttonClass,
  inputClass,
  secondaryButtonClass,
  str,
  tableClass,
  BdAddAction,
  BdIntentHint,
} from "@/components/business-development/shared"
import { ENQUIRY_STATUSES } from "@/lib/business-development/rules"
import { enquiriesPageData } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { isPartEnabledFor } from "@/lib/modules/access"
import { requireAreaPage } from "@/lib/session"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Enquiries" }
export default function EnquiriesPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

const QUEUES = { due: "Follow-ups due today", overdue: "Overdue follow-ups", upcoming: "Upcoming follow-ups (next 7 days)" } as const

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-enquiries", "bd:view")])
  const status = str(sp.status),
    assignee = str(sp.assignee),
    queueKey = str(sp.queue) as keyof typeof QUEUES
  const queue = queueKey in QUEUES ? queueKey : undefined
  // One BD context for list + assignees + queue (enquiriesPageData): three top-level BD calls here
  // serialised three org resolves/transactions/module checks on the single pooled socket.
  const [{ result, employees, tasks }, partEnabled] = await Promise.all([
    enquiriesPageData({
      search: str(sp.q),
      status: (ENQUIRY_STATUSES as readonly string[]).includes(status) ? status : undefined,
      assigneeId: user.role === "employee" ? undefined : assignee || undefined,
      cursor: str(sp.cursor) || undefined,
      queue,
      queueCursor: str(sp.qcursor) || undefined,
    }),
    can(user.role, "bd:manage") ? isPartEnabledFor(user, "bd-companies") : Promise.resolve(false),
  ])
  const canAdd = can(user.role, "bd:manage") && partEnabled
  return (
    <BdPage
      title="Enquiries"
      subtitle="Company enquiries and follow-up activity"
      action={canAdd ? <BdAddAction href="/dashboard/companies?intent=enquiry">New enquiry</BdAddAction> : undefined}
    >
      {str(sp.intent) === "quotation" && (
        <BdIntentHint>
          To create a quotation, open the enquiry it is for and use <strong>Create quotation</strong>.
        </BdIntentHint>
      )}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>a]:shrink-0 [&>a]:whitespace-nowrap max-sm:[&>a]:min-h-9 max-sm:[&>a]:px-3.5">
        {(Object.keys(QUEUES) as (keyof typeof QUEUES)[]).map((k) => (
          <Link key={k} className={queue === k ? buttonClass : secondaryButtonClass} href={`/dashboard/enquiries?queue=${k}`}>
            {QUEUES[k]}
          </Link>
        ))}
        <Link className="self-center px-1 text-primary underline-offset-4 hover:underline" href="/dashboard/companies">
          Companies
        </Link>
      </div>
      {queue && tasks && (
        <BdCard title={QUEUES[queue]}>
          <ul className="divide-y divide-border sm:hidden" aria-label={QUEUES[queue]}>
            {tasks.rows.map((t) => (
              <li key={t.task.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <Link className="min-w-0 truncate font-medium text-primary" href={`/dashboard/enquiries/${t.enquiry.id}`}>
                    {t.company.name}
                  </Link>
                  <span
                    className={
                      queue === "overdue" ? "shrink-0 text-sm font-semibold text-destructive" : "shrink-0 text-sm text-muted-foreground"
                    }
                  >
                    {formatDate(t.task.scheduledDate)}
                  </span>
                </div>
                <p className="mt-0.5 text-sm">{t.task.nextAction}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t.assignee ?? "Unassigned"} · {t.enquiry.status}
                </p>
              </li>
            ))}
            {!tasks.rows.length && <li className="py-6 text-center text-muted-foreground">Nothing in this queue.</li>}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Scheduled</th>
                  <th>Company</th>
                  <th>Next action</th>
                  <th>Assignee</th>
                  <th>Enquiry status</th>
                </tr>
              </thead>
              <tbody>
                {tasks.rows.map((t) => (
                  <tr key={t.task.id}>
                    <td className={queue === "overdue" ? "font-semibold text-destructive" : ""}>{formatDate(t.task.scheduledDate)}</td>
                    <td>
                      <Link className="text-primary hover:underline" href={`/dashboard/enquiries/${t.enquiry.id}`}>
                        {t.company.name}
                      </Link>
                    </td>
                    <td>{t.task.nextAction}</td>
                    <td>{t.assignee ?? "Unassigned"}</td>
                    <td>{t.enquiry.status}</td>
                  </tr>
                ))}
                {!tasks.rows.length && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-muted-foreground">
                      Nothing in this queue.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <BdCursorPager
            shown={tasks.rows.length}
            prevCursor={tasks.prevCursor}
            nextCursor={tasks.nextCursor}
            params={sp}
            path="/dashboard/enquiries"
            cursorParam="qcursor"
          />
          <Link className="mt-3 inline-block text-sm text-primary hover:underline" href={`/dashboard/enquiries?queue=${queue}`}>
            First page
          </Link>{" "}
          ·{" "}
          <Link className="text-sm text-primary hover:underline" href="/dashboard/enquiries">
            Clear queue view
          </Link>
        </BdCard>
      )}
      <BdCard title="Enquiry pipeline">
        <form className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" method="get">
          <LiveSearchInput
            className={`${inputClass} col-span-2 max-w-sm`}
            aria-label="Search enquiries"
            placeholder="Search company, contact, status, description"
            defaultValue={str(sp.q)}
          />
          <AppDropdown
            className="max-w-xs"
            name="status"
            aria-label="Status"
            defaultValue={status}
            options={[{ value: "", label: "All statuses" }, ...ENQUIRY_STATUSES.map((x) => ({ value: x, label: x }))]}
          />
          {user.role !== "employee" && (
            <AppDropdown
              className="max-w-xs"
              name="assignee"
              aria-label="Assignee"
              defaultValue={assignee}
              options={[
                { value: "", label: "All assignees" },
                { value: "none", label: "Unassigned" },
                ...employees.map((e) => ({ value: e.id, label: e.name })),
              ]}
            />
          )}
          <button className={`${buttonClass} col-span-2 sm:col-auto`}>Filter</button>
        </form>
        <ul className="divide-y divide-border sm:hidden" aria-label="Enquiries">
          {result.rows.map((x) => (
            <li key={x.enquiry.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <Link className="min-w-0 truncate font-medium text-primary" href={`/dashboard/enquiries/${x.enquiry.id}`}>
                  {x.company.name}
                </Link>
                <Badge
                  className="shrink-0"
                  variant={
                    x.enquiry.status === "Interested"
                      ? "default"
                      : x.enquiry.status === "Not Interested" || x.enquiry.status === "Closed - No Response"
                        ? "destructive"
                        : "secondary"
                  }
                >
                  {x.enquiry.status}
                </Badge>
              </div>
              <p className="mt-0.5 text-sm">{[x.service?.name, x.source?.name].filter(Boolean).join(" · ") || "—"}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {formatDate(x.enquiry.enquiryDate)} · {x.assignee ?? "Unassigned"} · <span className="capitalize">{x.enquiry.priority}</span>
              </p>
              {x.enquiry.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{x.enquiry.description}</p>}
            </li>
          ))}
          {!result.rows.length && <li className="py-8 text-center text-muted-foreground">{str(sp.q) || status || assignee || queueKey || str(sp.cursor) ? "No enquiries match these filters." : "No enquiries yet. Open a company and choose Add enquiry."}</li>}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Company</th>
                <th>Service</th>
                <th>Source</th>
                <th>Assignee</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((x) => (
                <tr key={x.enquiry.id}>
                  <td>{formatDate(x.enquiry.enquiryDate)}</td>
                  <td>
                    <Link className="text-primary hover:underline" href={`/dashboard/enquiries/${x.enquiry.id}`}>
                      {x.company.name}
                    </Link>
                  </td>
                  <td>{x.service?.name ?? "—"}</td>
                  <td>{x.source?.name ?? "—"}</td>
                  <td>{x.assignee ?? "Unassigned"}</td>
                  <td className="capitalize">{x.enquiry.priority}</td>
                  <td>
                    <Badge
                      variant={
                        x.enquiry.status === "Interested"
                          ? "default"
                          : x.enquiry.status === "Not Interested" || x.enquiry.status === "Closed - No Response"
                            ? "destructive"
                            : "secondary"
                      }
                    >
                      {x.enquiry.status}
                    </Badge>
                  </td>
                  <td className="max-w-xs truncate">{x.enquiry.description}</td>
                </tr>
              ))}
              {!result.rows.length && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-muted-foreground">
                    {str(sp.q) || status || assignee || queueKey || str(sp.cursor) ? "No enquiries match these filters." : "No enquiries yet. Open a company and choose Add enquiry."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <BdCursorPager
          total={result.total}
          shown={result.rows.length}
          prevCursor={result.prevCursor}
          nextCursor={result.nextCursor}
          params={sp}
          path="/dashboard/enquiries"
        />
      </BdCard>
    </BdPage>
  )
}
