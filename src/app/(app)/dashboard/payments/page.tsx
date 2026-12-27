import { Suspense } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { BdList, BdStatus } from "@/components/business-development/bd-list"
import { BdPage } from "@/components/business-development/bd-page"
import { RecordPaymentButton } from "@/components/business-development/steps"
import { BdCursorPager, BdSaved, money, str } from "@/components/business-development/shared"
import { bdAccess } from "@/lib/business-development/access"
import { bdArchiveSchemaReady, paymentRegister, unpaidInvoicesByCompany } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { PaymentActions } from "./payment-actions"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Payments" }
export default function PaymentsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

const PATH = "/dashboard/payments"

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-invoices", "bd:view")])
  const access = await bdAccess(user)
  if (user.role === "employee")
    return (
      <BdPage title="Payments" access={access} section={PATH}>
        <p className="text-sm text-muted-foreground">
          The payments register is available to finance staff. Your assigned invoices show their payment history on each invoice.
        </p>
      </BdPage>
    )
  const finance = can(user.role, "bd:finance")
  const q = str(sp.q).trim()
  const [result, archiveReady] = await Promise.all([
    paymentRegister({ search: q || undefined, cursor: str(sp.cursor) || undefined }),
    access.archive ? bdArchiveSchemaReady() : Promise.resolve(false),
  ])
  const companies = [...new Set(result.rows.filter((r) => r.unallocatedMinor > 0).map((r) => r.payment.companyId))]
  const openInvoices = finance ? await unpaidInvoicesByCompany(companies) : {}
  return (
    <BdPage title="Payments" subtitle="Money you received" access={access} section={PATH}>
      <BdSaved saved={sp.saved} />
      <BdList
        label="Payments"
        search={{ label: "Search payments", placeholder: "Search company, reference, method or invoice number", value: q }}
        rows={result.rows.map((x) => {
          const { payment: p, company } = x
          const invoices = (openInvoices[p.companyId] ?? []).filter((i) => i.invoice.currency === p.currency)
          return {
            id: p.id,
            href: `/dashboard/companies/${company.id}/balance`,
            title: company.name,
            sub: [p.method, p.reference].filter(Boolean).join(" · "),
            facts: [
              formatDate(p.paymentDate),
              x.reversal ? `Reversed on ${formatDate(x.reversal.paymentDate)}: ${x.reversal.notes}` : null,
            ],
            status: <BdStatus status={x.status} />,
            amount: money(p.amountMinor, p.currency),
            amountNote: x.unallocatedMinor > 0 && !x.reversal && `${money(x.unallocatedMinor, p.currency)} not on an invoice`,
            action: finance && (
              <PaymentActions
                key={`${p.id}-${x.unallocatedMinor}`}
                paymentId={p.id}
                name={`${company.name} · ${money(p.amountMinor, p.currency)}`}
                reversed={!!x.reversal}
                invoices={invoices.map((i) => ({
                  value: i.invoice.id,
                  label: `${i.invoice.invoiceNumber} · due ${money(i.outstandingMinor, i.invoice.currency)}`,
                }))}
                amount={x.unallocatedMinor > 0 && invoices[0] ? (Math.min(x.unallocatedMinor, invoices[0].outstandingMinor) / 100).toFixed(2) : ""}
                archive={
                  access.archive && (
                    <BdArchiveAction
                      kind="payment"
                      id={p.id}
                      title={`Archive this payment from ${company.name}?`}
                      description="This archives the payment and its reversal, if any. It leaves the register, totals and reports, and its allocations stop counting toward invoice balances. For a real money mistake, reverse the payment instead. Nothing is deleted."
                      schemaReady={archiveReady}
                      archivedAt={null}
                      archiveReason={null}
                    />
                  )
                }
              />
            ),
            more: x.allocations.length > 0 && (
              <ul aria-label="Invoices it was put on" className="flex flex-wrap gap-2">
                {x.allocations.map((a) => (
                  <li key={a.allocation.id}>
                    <Link
                      className="inline-flex items-center rounded-full bg-muted px-3 py-1 text-caption max-sm:min-h-11 outline-none hover:text-primary hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"
                      href={`/dashboard/invoices/${a.allocation.invoiceId}`}
                    >
                      {a.invoiceNumber} · {a.allocation.reversesAllocationId ? "reversed −" : ""}
                      {money(a.allocation.amountMinor, p.currency)}
                    </Link>
                  </li>
                ))}
              </ul>
            ),
          }
        })}
        clear={q ? PATH : undefined}
        narrowed={!!str(sp.cursor)}
        empty={{ title: "No payments yet", description: "Record money when it comes in.", action: finance && <RecordPaymentButton /> }}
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
