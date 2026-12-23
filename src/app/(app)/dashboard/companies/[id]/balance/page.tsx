import { formatDate } from "@/lib/dates"
import { requireAreaPage } from "@/lib/session"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdCursorPager, BdPage, buttonClass, str, tableClass } from "@/components/business-development/shared"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { companyDetail, invoicePage, unallocatedPayments } from "@/lib/business-development/service"

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Company balance" }
export default function CompanyBalancePage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ params, searchParams }: Props) {
  await requireAreaPage("bd-companies", "bd:view")
  const [{ id }, sp] = await Promise.all([params, searchParams]),
    detail = await companyDetail(id)
  if (!detail) notFound()
  // Totals need every invoice of this one company (summed, not rendered); the table below is keyset-paged.
  const [allInvoices, pageInvoices, unapplied] = await Promise.all([
    invoicePage({ companyId: id, all: true }),
    invoicePage({ companyId: id, cursor: str(sp.cursor) || undefined }),
    unallocatedPayments({ companyId: id, cursor: str(sp.ucursor) || undefined }),
  ])
  const all = allInvoices.rows,
    own = pageInvoices.rows,
    ownUnapplied = unapplied.rows
  const currencies = [...new Set(all.map((x) => x.invoice.currency))].sort()
  return (
    <BdPage title={`${detail.company.name} balance`} subtitle="Invoice balances from allocated payments">
      <div className="flex gap-3">
        <Link className="text-primary hover:underline" href={`/dashboard/companies/${id}`}>
          ← Company
        </Link>
        <Link className={buttonClass} href={`/dashboard/payments/new?company=${id}`}>
          Record payment
        </Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {currencies.map((currency) => {
          const rows = all.filter((x) => x.invoice.currency === currency)
          return (
            <BdCard key={currency} title={currency}>
              <dl className="grid gap-2 text-sm">
                <div className="flex justify-between">
                  <dt>Invoiced</dt>
                  <dd>
                    {formatMinorAmount(
                      rows.reduce((sum, x) => sum + x.invoice.amountMinor, 0),
                      currency,
                    )}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt>Collected</dt>
                  <dd>
                    {formatMinorAmount(
                      rows.reduce((sum, x) => sum + x.allocatedMinor, 0),
                      currency,
                    )}
                  </dd>
                </div>
                <div className="flex justify-between font-semibold">
                  <dt>Outstanding</dt>
                  <dd>
                    {formatMinorAmount(
                      rows.reduce((sum, x) => sum + x.outstandingMinor, 0),
                      currency,
                    )}
                  </dd>
                </div>
              </dl>
            </BdCard>
          )
        })}
      </div>
      <BdCard title="Invoice balances">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Date</th>
                <th>Due</th>
                <th>Currency</th>
                <th>Invoiced</th>
                <th>Allocated</th>
                <th>Outstanding</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {own.map((x) => (
                <tr key={x.invoice.id}>
                  <td>{x.invoice.invoiceNumber}</td>
                  <td>{formatDate(x.invoice.invoiceDate)}</td>
                  <td>{formatDate(x.invoice.dueDate)}</td>
                  <td>{x.invoice.currency}</td>
                  <td>{formatMinorAmount(x.invoice.amountMinor, x.invoice.currency)}</td>
                  <td>{formatMinorAmount(x.allocatedMinor, x.invoice.currency)}</td>
                  <td>{formatMinorAmount(x.outstandingMinor, x.invoice.currency)}</td>
                  <td>{x.status}</td>
                </tr>
              ))}
              {!own.length && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-muted-foreground">
                    No invoices for this company.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <BdCursorPager
          total={pageInvoices.total}
          shown={own.length}
          prevCursor={pageInvoices.prevCursor}
          nextCursor={pageInvoices.nextCursor}
          params={sp}
          path={`/dashboard/companies/${id}/balance`}
        />
      </BdCard>
      {(ownUnapplied.length > 0 || unapplied.hasPrev) && (
        <BdCard title="Unapplied payments">
          <ul className="grid gap-2 text-sm">
            {ownUnapplied.map((x) => (
              <li key={x.payment.id}>
                {formatDate(x.payment.paymentDate)} · {x.payment.reference ?? "No reference"} ·{" "}
                {formatMinorAmount(x.unallocatedMinor, x.payment.currency)}
              </li>
            ))}
          </ul>
          <BdCursorPager
            total={unapplied.total}
            shown={ownUnapplied.length}
            prevCursor={unapplied.prevCursor}
            nextCursor={unapplied.nextCursor}
            params={sp}
            path={`/dashboard/companies/${id}/balance`}
            cursorParam="ucursor"
          />
        </BdCard>
      )}
    </BdPage>
  )
}
