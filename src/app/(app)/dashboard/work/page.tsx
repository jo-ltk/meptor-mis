import { formatDate } from "@/lib/dates"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { AppDropdown } from "@/components/ui/app-dropdown"
import Link from "next/link"
import {
  BdCard,
  BdPage,
  BdCursorPager,
  buttonClass,
  money,
  str,
  tableClass,
  BdAddAction,
  BdIntentHint,
} from "@/components/business-development/shared"
import { WORK_STATUSES } from "@/lib/business-development/rules"
import { workPage } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { isPartEnabledFor } from "@/lib/modules/access"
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

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-work-orders", "bd:view")])
  const status = (WORK_STATUSES as readonly string[]).includes(str(sp.status)) ? str(sp.status) : ""
  const [result, partEnabled] = await Promise.all([
    workPage({ status: status || undefined, cursor: str(sp.cursor) || undefined }),
    can(user.role, "bd:manage") ? isPartEnabledFor(user, "bd-quotations") : Promise.resolve(false),
  ])
  const canAdd = can(user.role, "bd:manage") && partEnabled
  return (
    <BdPage
      title="Work orders"
      subtitle="Work confirmed from accepted quotations"
      action={canAdd ? <BdAddAction href="/dashboard/quotations?intent=work">New work order</BdAddAction> : undefined}
    >
      {str(sp.intent) === "invoice" && (
        <BdIntentHint>
          To create an invoice, open the work order it is for and use <strong>Create invoice</strong>.
        </BdIntentHint>
      )}
      <BdCard title="Work register">
        <form className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:flex-wrap" method="get">
          <AppDropdown
            className="max-w-xs"
            name="status"
            aria-label="Status"
            defaultValue={status}
            options={[{ value: "", label: "All statuses" }, ...WORK_STATUSES.map((x) => ({ value: x, label: x }))]}
          />
          <button className={buttonClass}>Filter</button>
        </form>
        <ul className="divide-y divide-border sm:hidden" aria-label="Work orders">
          {result.rows.map(({ work, company, assignee }) => (
            <li key={work.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link className="font-medium text-primary" href={`/dashboard/work/${work.id}`}>
                    {work.orderNumber}
                  </Link>
                  <Link className="line-clamp-2 text-sm" href={`/dashboard/companies/${company.id}`}>
                    {company.name}
                  </Link>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-semibold tabular-nums">{money(work.agreedAmountMinor, work.currency)}</p>
                  <p className="text-xs text-muted-foreground">{work.status}</p>
                </div>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {assignee ?? "Unassigned"} · <span className="whitespace-nowrap">{formatDate(work.startDate)}</span> →{" "}
                <span className="whitespace-nowrap">{formatDate(work.expectedEndDate)}</span>
              </p>
            </li>
          ))}
          {!result.rows.length && (
            <li className="py-8 text-center text-muted-foreground">
              {status ? "No work orders with this status." : "Accepted quotations create work orders automatically."}
            </li>
          )}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Order</th>
                <th>Company</th>
                <th>Assignee</th>
                <th>Start</th>
                <th>Expected end</th>
                <th>Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map(({ work, company, assignee }) => (
                <tr key={work.id}>
                  <td>
                    <Link className="text-primary hover:underline" href={`/dashboard/work/${work.id}`}>
                      {work.orderNumber}
                    </Link>
                  </td>
                  <td>
                    <Link className="text-primary hover:underline" href={`/dashboard/companies/${company.id}`}>
                      {company.name}
                    </Link>
                  </td>
                  <td>{assignee ?? "Unassigned"}</td>
                  <td>{formatDate(work.startDate)}</td>
                  <td>{formatDate(work.expectedEndDate)}</td>
                  <td>{money(work.agreedAmountMinor, work.currency)}</td>
                  <td>{work.status}</td>
                </tr>
              ))}
              {!result.rows.length && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-muted-foreground">
                    {status ? "No work orders with this status." : "Accepted quotations create work orders automatically."}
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
          path="/dashboard/work"
        />
      </BdCard>
    </BdPage>
  )
}
