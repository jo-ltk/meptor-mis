import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdList, BdStatus } from "@/components/business-development/bd-list"
import { BdPage } from "@/components/business-development/bd-page"
import { BdCursorPager, BdIntentHint, str } from "@/components/business-development/shared"
import { NewEnquiryButton, OpenOnArrival, StepButton } from "@/components/business-development/steps"
import { UrlSelect } from "@/components/records/url-select"
import { bdAccess } from "@/lib/business-development/access"
import { ENQUIRY_CLOSED, enquiryStep } from "@/lib/business-development/next-step"
import { ENQUIRY_STATUSES } from "@/lib/business-development/rules"
import { enquiriesPageData } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { foundIn } from "@/lib/search-match"
import { can } from "@/lib/permissions"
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

const PATH = "/dashboard/enquiries"
const QUEUES = { due: "Call today", overdue: "Overdue calls", upcoming: "Next 7 days" } as const
type Queue = keyof typeof QUEUES
const TABS = [{ value: "", label: "All", href: PATH }, ...(Object.keys(QUEUES) as Queue[]).map((k) => ({ value: k, label: QUEUES[k], href: `${PATH}?queue=${k}` }))]

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-enquiries", "bd:view")])
  const q = str(sp.q),
    assignee = user.role === "employee" ? "" : str(sp.assignee),
    status = (ENQUIRY_STATUSES as readonly string[]).includes(str(sp.status)) ? str(sp.status) : "",
    queue = str(sp.queue) in QUEUES ? (str(sp.queue) as Queue) : undefined
  const [access, { result, employees, tasks }] = await Promise.all([
    bdAccess(user),
    // One BD context for the list, the assignees and the queue: they share the single pooled connection.
    enquiriesPageData({
      search: q,
      status: status || undefined,
      assigneeId: assignee || undefined,
      cursor: str(sp.cursor) || undefined,
      queue,
      queueCursor: str(sp.qcursor) || undefined,
    }),
  ])
  const canAdd = can(user.role, "bd:manage") && access.tabs.some((t) => t.href === "/dashboard/companies")
  const canCall = can(user.role, "bd:assigned:write")
  const intent = str(sp.intent)
  const tabs = { value: queue ?? "", items: TABS }
  return (
    <BdPage
      title="Enquiries"
      subtitle="Who asked for what, and who to call back"
      access={access}
      section={PATH}
      action={canAdd ? <NewEnquiryButton /> : undefined}
    >
      {canAdd && intent === "enquiry" && <OpenOnArrival what={{ enquiry: true }} />}
      {intent === "quotation" && (
        <BdIntentHint>
          Find the enquiry and press <strong>Make quotation</strong>.
        </BdIntentHint>
      )}
      {canCall && intent === "follow-up" && (
        <BdIntentHint>
          Find the enquiry and press <strong>Log call</strong>. You pick the day of the next call there too.
        </BdIntentHint>
      )}
      {tasks ? (
        <BdList
          label="Enquiries"
          tabs={tabs}
          rows={tasks.rows.map(({ task: t, enquiry: e, company, assignee }) => ({
            id: t.id,
            href: `${PATH}/${e.id}`,
            title: company.name,
            sub: t.nextAction,
            facts: [assignee ?? "Unassigned", e.status],
            status: <BdStatus status={queue === "overdue" ? "Overdue" : ""}>{formatDate(t.scheduledDate)}</BdStatus>,
            action: canCall && (
              <StepButton
                step={{ kind: "call", enquiryId: e.id, name: company.name, taskId: t.id, todo: t.nextAction ?? undefined }}
                stay
                size="sm"
                variant="secondary"
              />
            ),
          }))}
          empty={{ title: "Nobody to call", description: "Nothing is planned here." }}
        >
          <BdCursorPager
            shown={tasks.rows.length}
            prevCursor={tasks.prevCursor}
            nextCursor={tasks.nextCursor}
            params={sp}
            path={PATH}
            cursorParam="qcursor"
          />
        </BdList>
      ) : (
        result && (
          <BdList
            label="Enquiries"
            tabs={tabs}
            search={{ label: "Search enquiries", placeholder: "Search company, contact, status, description", value: q }}
            filters={
              <>
                <UrlSelect
                  param="status"
                  label="Status"
                  value={status}
                  options={[{ value: "", label: "All statuses" }, ...ENQUIRY_STATUSES.map((x) => ({ value: x, label: x }))]}
                />
                {user.role !== "employee" && (
                  <UrlSelect
                    param="assignee"
                    label="Assignee"
                    value={assignee}
                    options={[
                      { value: "", label: "Everyone" },
                      { value: "none", label: "Unassigned" },
                      ...employees.map((e) => ({ value: e.id, label: e.name })),
                    ]}
                  />
                )}
              </>
            }
            rows={result.rows.map(({ enquiry: e, company, service, source, assignee }) => {
              const call =
                canCall && !ENQUIRY_CLOSED.includes(e.status) ? ({ kind: "call", enquiryId: e.id, name: company.name } as const) : null
              const step =
                intent === "follow-up" ? call : (enquiryStep({ id: e.id, status: e.status, company: company.name }, access.can) ?? call)
              return {
                id: e.id,
                href: `${PATH}/${e.id}`,
                title: company.name,
                sub: e.description,
                facts: [
                  formatDate(e.enquiryDate),
                  assignee ?? "Unassigned",
                  service?.name,
                  source?.name && `From ${source.name}`,
                  foundIn(q, [["Contact", e.contact]]),
                  e.priority !== "normal" && <span className="capitalize">{e.priority} priority</span>,
                ],
                status: <BdStatus status={e.status} />,
                action: step && <StepButton step={step} size="sm" variant="secondary" />,
              }
            })}
            clear={q || status || assignee ? PATH : undefined}
            narrowed={!!str(sp.cursor)}
            empty={{ title: "No enquiries yet", description: "Write down who asked for what.", action: canAdd && <NewEnquiryButton /> }}
          >
            <BdCursorPager
              total={result.total}
              shown={result.rows.length}
              prevCursor={result.prevCursor}
              nextCursor={result.nextCursor}
              params={sp}
              path={PATH}
            />
          </BdList>
        )
      )}
    </BdPage>
  )
}
