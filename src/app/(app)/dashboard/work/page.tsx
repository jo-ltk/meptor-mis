import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdList, BdStatus, statusTabs } from "@/components/business-development/bd-list"
import { BdPage } from "@/components/business-development/bd-page"
import { BdAddAction, BdCursorPager, BdIntentHint, money, str } from "@/components/business-development/shared"
import { StepButton } from "@/components/business-development/steps"
import { bdAccess } from "@/lib/business-development/access"
import { workStep } from "@/lib/business-development/next-step"
import { WORK_STATUSES } from "@/lib/business-development/rules"
import { workPage } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { requireAreaPage } from "@/lib/session"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Work orders" }
export default function WorkPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

const PATH = "/dashboard/work"

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-work-orders", "bd:view")])
  const status = (WORK_STATUSES as readonly string[]).includes(str(sp.status)) ? str(sp.status) : ""
  const q = str(sp.q).trim()
  const [access, result] = await Promise.all([bdAccess(user), workPage({ search: q || undefined, status: status || undefined, cursor: str(sp.cursor) || undefined })])
  return (
    <BdPage
      title="Work orders"
      subtitle="Jobs the client said yes to"
      access={access}
      section={PATH}
      action={access.can.manage ? <BdAddAction href="/dashboard/quotations?intent=work">New work order</BdAddAction> : undefined}
    >
      {str(sp.intent) === "invoice" && (
        <BdIntentHint>
          Find the job and press <strong>Work is done</strong> or <strong>Create invoice</strong>. The invoice is filled in for you.
        </BdIntentHint>
      )}
      <BdList
        label="Work orders"
        tabs={{ value: status, items: statusTabs(PATH, WORK_STATUSES, q) }}
        search={{ label: "Search work orders", placeholder: "Search company or work order number", value: q }}
        rows={result.rows.map(({ work: w, company, assignee, remainingMinor }) => {
          const step = workStep({ id: w.id, status: w.status, number: w.orderNumber, remainingMinor }, access.can)
          return {
            id: w.id,
            href: `${PATH}/${w.id}`,
            title: company.name,
            sub: w.orderNumber,
            facts: [
              assignee ?? "Unassigned",
              w.startDate && `Started ${formatDate(w.startDate)}`,
              w.expectedEndDate && w.status !== "Completed" && `Finish by ${formatDate(w.expectedEndDate)}`,
            ],
            status: <BdStatus status={w.status} />,
            amount: money(w.agreedAmountMinor, w.currency),
            amountNote:
              w.status === "Cancelled" ? undefined : remainingMinor <= 0 ? "Fully invoiced" : `${money(remainingMinor, w.currency)} to invoice`,
            action: step && <StepButton step={step} size="sm" variant="secondary" />,
          }
        })}
        empty={
          q
            ? { title: "No match", description: "No work orders match this search." }
            : status || str(sp.cursor)
            ? { title: "No work orders here", description: "No work orders with this status." }
            : { title: "No work yet", description: "A work order is made by itself when the client says yes to a quotation." }
        }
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
    </BdPage>
  )
}
