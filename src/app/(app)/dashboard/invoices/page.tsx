import { formatDate } from "@/lib/dates"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { AppDropdown } from "@/components/ui/app-dropdown"
import Link from "next/link"
import {
  BdCard,
  BdError,
  BdPage,
  BdCursorPager,
  BdSaved,
  buttonClass,
  money,
  str,
  tableClass,
  BdAddAction,
} from "@/components/business-development/shared"
import { invoicePage } from "@/lib/business-development/service"
import { requireAreaPage } from "@/lib/session"
import { can } from "@/lib/permissions"
import { isPartEnabledFor } from "@/lib/modules/access"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Invoices" }
export default function InvoicesPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

const STATUSES = ["Unpaid", "Outstanding", "Overdue", "Partially paid", "Paid"]

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-invoices", "bd:view")])
  const status = STATUSES.includes(str(sp.status)) ? str(sp.status) : ""
  const [result, partEnabled] = await Promise.all([
    invoicePage({ status: status || undefined, cursor: str(sp.cursor) || undefined }),
    can(user.role, "bd:finance") ? isPartEnabledFor(user, "bd-work-orders") : Promise.resolve(false),
  ])
  const canAdd = can(user.role, "bd:finance") && partEnabled
  return (
    <BdPage
      title="Invoices"
      subtitle="Balances are calculated from payment allocations"
      action={canAdd ? <BdAddAction href="/dashboard/work?intent=invoice">New invoice</BdAddAction> : undefined}
    >
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      <div className="-mx-4 flex items-center gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 [&>a]:shrink-0 [&>a]:whitespace-nowrap">
        {can(user.role, "bd:finance") && (
          <Link className={buttonClass} href="/dashboard/payments/new">
            Record payment
          </Link>
        )}
        {user.role !== "employee" && (
          <Link className="self-center text-primary hover:underline" href="/dashboard/payments">
            Payments register
          </Link>
        )}
        <Link className="self-center text-primary hover:underline" href="/dashboard/work">
          Work orders
        </Link>
      </div>
      <BdCard title="Invoice register">
        <form className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:flex-wrap" method="get">
          <AppDropdown
            className="max-w-xs"
            name="status"
            aria-label="Status"
            defaultValue={status}
            options={[{ value: "", label: "All invoices" }, ...STATUSES.map((x) => ({ value: x, label: x }))]}
          />
          <button className={buttonClass}>Filter</button>
        </form>
        <ul className="divide-y divide-border sm:hidden" aria-label="Invoices">
          {result.rows.map((x) => (
            <li key={x.invoice.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link className="font-medium text-primary" href={`/dashboard/invoices/${x.invoice.id}`}>
                    {x.invoice.invoiceNumber}
                  </Link>
                  <Link className="line-clamp-2 text-sm" href={`/dashboard/companies/${x.company.id}`}>
                    {x.company.name}
                  </Link>
                </div>
                <span
                  className={
                    x.status === "Overdue"
                      ? "shrink-0 rounded-full bg-destructive-soft px-2.5 py-1 text-xs font-medium text-destructive"
                      : "shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground"
                  }
                >
                  {x.status}
                </span>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-3">
                <span className="text-xs text-muted-foreground">Outstanding</span>
                <span className="font-semibold tabular-nums">{money(x.outstandingMinor, x.invoice.currency)}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                Total {money(x.invoice.amountMinor, x.invoice.currency)} · Paid {money(x.allocatedMinor, x.invoice.currency)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                <span className="whitespace-nowrap">{formatDate(x.invoice.invoiceDate)}</span>
                {x.invoice.dueDate && (
                  <>
                    {" "}
                    · due <span className="whitespace-nowrap">{formatDate(x.invoice.dueDate)}</span>
                  </>
                )}
              </p>
            </li>
          ))}
          {!result.rows.length && (
            <li className="py-8 text-center text-muted-foreground">{status ? "No invoices with this status." : "No invoices yet. Open a work order to create one."}</li>
          )}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Company</th>
                <th>Invoice date</th>
                <th>Due</th>
                <th>Total</th>
                <th>Allocated</th>
                <th>Outstanding</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((x) => (
                <tr key={x.invoice.id}>
                  <td>
                    <Link className="text-primary hover:underline" href={`/dashboard/invoices/${x.invoice.id}`}>
                      {x.invoice.invoiceNumber}
                    </Link>
                  </td>
                  <td>
                    <Link className="text-primary hover:underline" href={`/dashboard/companies/${x.company.id}`}>
                      {x.company.name}
                    </Link>
                  </td>
                  <td>{formatDate(x.invoice.invoiceDate)}</td>
                  <td>{formatDate(x.invoice.dueDate)}</td>
                  <td>{money(x.invoice.amountMinor, x.invoice.currency)}</td>
                  <td>{money(x.allocatedMinor, x.invoice.currency)}</td>
                  <td className="font-semibold">{money(x.outstandingMinor, x.invoice.currency)}</td>
                  <td className={x.status === "Overdue" ? "font-medium text-destructive" : ""}>{x.status}</td>
                </tr>
              ))}
              {!result.rows.length && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-muted-foreground">
                    {status ? "No invoices with this status." : "No invoices yet. Open a work order to create one."}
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
          path="/dashboard/invoices"
        />
      </BdCard>
    </BdPage>
  )
}
