import { formatDate } from "@/lib/dates"
import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import {
  BdCard,
  BdError,
  BdPage,
  BdCursorPager,
  BdSaved,
  money,
  str,
  tableClass,
  BdAddAction,
} from "@/components/business-development/shared"
import { bdArchiveSchemaReady, paymentRegister, unpaidInvoicesByCompany } from "@/lib/business-development/service"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { PaymentRegisterForms } from "./payment-register-forms"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Payments" }
export default function PaymentsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-invoices", "bd:view")])
  if (user.role === "employee")
    return (
      <BdPage title="Payments">
        <p className="text-sm text-muted-foreground">
          The payments register is available to finance staff. Your assigned invoices show their payment history on each invoice.
        </p>
      </BdPage>
    )
  const finance = can(user.role, "bd:finance")
  const canArchive = can(user.role, "records:archive")
  const [result, archiveReady] = await Promise.all([
    paymentRegister({ cursor: str(sp.cursor) || undefined }),
    canArchive ? bdArchiveSchemaReady() : Promise.resolve(false),
  ])
  const companies = [...new Set(result.rows.filter((r) => r.unallocatedMinor > 0).map((r) => r.payment.companyId))]
  const openInvoices = finance ? await unpaidInvoicesByCompany(companies) : {}
  return (
    <BdPage
      title="Payments"
      subtitle="Receipts, allocations to invoices, and reversals"
      action={finance ? <BdAddAction href="/dashboard/payments/new">Record payment</BdAddAction> : undefined}
    >
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      <BdCard title="Payment register">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Received</th>
                <th>Company</th>
                <th>Reference</th>
                <th>Method</th>
                <th className="text-right">Amount</th>
                <th className="text-right">Allocated</th>
                <th className="text-right">Unapplied</th>
                <th>Status</th>
                <th>Allocations</th>
                {finance && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((x) => {
                const invs = (openInvoices[x.payment.companyId] ?? []).filter((i) => i.invoice.currency === x.payment.currency)
                return (
                  <tr key={x.payment.id} className="align-top">
                    <td>{formatDate(x.payment.paymentDate)}</td>
                    <td>
                      <Link className="text-primary hover:underline" href={`/dashboard/companies/${x.company.id}/balance`}>
                        {x.company.name}
                      </Link>
                    </td>
                    <td>{x.payment.reference ?? "—"}</td>
                    <td>{x.payment.method ?? "—"}</td>
                    <td className="text-right">{money(x.payment.amountMinor, x.payment.currency)}</td>
                    <td className="text-right">{money(x.allocatedMinor, x.payment.currency)}</td>
                    <td className="text-right">{money(x.unallocatedMinor, x.payment.currency)}</td>
                    <td>
                      {x.status}
                      {x.reversal && (
                        <div className="text-xs text-muted-foreground">
                          on {formatDate(x.reversal.paymentDate)}: {x.reversal.notes}
                        </div>
                      )}
                    </td>
                    <td>
                      <ul className="grid gap-0.5 text-xs">
                        {x.allocations.map((a) => (
                          <li key={a.allocation.id}>
                            <Link className="text-primary hover:underline" href={`/dashboard/invoices/${a.allocation.invoiceId}`}>
                              {a.invoiceNumber}
                            </Link>{" "}
                            {a.allocation.reversesAllocationId ? "reversed −" : ""}
                            {money(a.allocation.amountMinor, x.payment.currency)}
                          </li>
                        ))}
                        {!x.allocations.length && <li className="text-muted-foreground">None</li>}
                      </ul>
                    </td>
                    {finance && (
                      <td className="min-w-64">
                        {x.reversal ? (
                          canArchive && (
                            <BdArchiveAction
                              kind="payment"
                              id={x.payment.id}
                              title={`Archive this payment from ${x.company.name}?`}
                              description="This archives the payment and its reversal. It leaves the register, totals and reports, and its allocations stop counting toward invoice balances. Nothing is deleted."
                              schemaReady={archiveReady}
                              archivedAt={null}
                              archiveReason={null}
                            />
                          )
                        ) : (
                          <PaymentRegisterForms
                            key={`${x.payment.id}-${x.unallocatedMinor}`}
                            paymentId={x.payment.id}
                            invoices={invs.map((i) => ({
                              value: i.invoice.id,
                              label: `${i.invoice.invoiceNumber} · due ${money(i.outstandingMinor, i.invoice.currency)}`,
                            }))}
                            amount={invs[0] ? (Math.min(x.unallocatedMinor, invs[0].outstandingMinor) / 100).toFixed(2) : ""}
                            canAllocate={x.unallocatedMinor > 0}
                            archive={
                              canArchive && (
                                <BdArchiveAction
                                  kind="payment"
                                  id={x.payment.id}
                                  title={`Archive this payment from ${x.company.name}?`}
                                  description="This archives the payment and its reversal, if any. It leaves the register, totals and reports, and its allocations stop counting toward invoice balances. For a real money mistake, reverse the payment instead. Nothing is deleted."
                                  schemaReady={archiveReady}
                                  archivedAt={null}
                                  archiveReason={null}
                                />
                              )
                            }
                          />
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
              {!result.rows.length && (
                <tr>
                  <td colSpan={finance ? 10 : 9} className="py-8 text-center text-muted-foreground">
                    No payments yet. Open an unpaid invoice and choose Record payment.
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
          path="/dashboard/payments"
        />
      </BdCard>
    </BdPage>
  )
}
