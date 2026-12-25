import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { notFound } from "next/navigation"
import { BdList, BdStatus } from "@/components/business-development/bd-list"
import { BdPage } from "@/components/business-development/bd-page"
import { BdCard, BdCursorPager, BdFacts, BdLink, BdTable, str } from "@/components/business-development/shared"
import { StepButton } from "@/components/business-development/steps"
import { bdAccess } from "@/lib/business-development/access"
import { invoiceStep } from "@/lib/business-development/next-step"
import { formatMinorAmount } from "@/lib/business-development/rules"
import { companyDetail, invoicePage, unallocatedPayments } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { requireAreaPage } from "@/lib/session"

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
  const user = await requireAreaPage("bd-companies", "bd:view")
  const [{ id }, sp] = await Promise.all([params, searchParams]),
    detail = await companyDetail(id)
  if (!detail) notFound()
  const { company } = detail,
    active = !detail.archive.archivedAt,
    path = `/dashboard/companies/${id}/balance`
  // Totals need every invoice of this one company (summed, not rendered); the list below is keyset-paged.
  const [access, all, own, unapplied] = await Promise.all([
    bdAccess(user),
    invoicePage({ companyId: id, all: true }),
    invoicePage({ companyId: id, cursor: str(sp.cursor) || undefined }),
    unallocatedPayments({ companyId: id, cursor: str(sp.ucursor) || undefined }),
  ])
  const currencies = [...new Set(all.rows.map((x) => x.invoice.currency))].sort()
  return (
    <BdPage
      title={`${company.name} balance`}
      subtitle="What they owe and what they paid"
      access={access}
      section="/dashboard/companies"
      payFrom={active ? { id, name: company.name } : null}
    >
      <BdLink href={`/dashboard/companies/${id}`}>← {company.name}</BdLink>
      {currencies.map((currency) => {
        const rows = all.rows.filter((x) => x.invoice.currency === currency)
        const sum = (of: (x: (typeof rows)[number]) => number) => formatMinorAmount(rows.reduce((n, x) => n + of(x), 0), currency)
        return (
          <BdCard key={currency} title={currencies.length > 1 ? `Balance in ${currency}` : "Balance"}>
            <BdFacts
              items={[
                ["Still to pay", <span key="o" className="text-xl font-semibold">{sum((x) => x.outstandingMinor)}</span>],
                ["Invoiced", sum((x) => x.invoice.amountMinor)],
                ["Paid", sum((x) => x.allocatedMinor)],
              ]}
            />
          </BdCard>
        )
      })}
      <BdList
        label="Invoices"
        rows={own.rows.map(({ invoice: i, status, allocatedMinor, outstandingMinor }) => {
          const step = active ? invoiceStep({ id: i.id, companyId: id, number: i.invoiceNumber, outstandingMinor }, access.can) : null
          return {
            id: i.id,
            href: `/dashboard/invoices/${i.id}`,
            title: i.invoiceNumber,
            facts: [formatDate(i.invoiceDate), i.dueDate && `Pay by ${formatDate(i.dueDate)}`],
            status: <BdStatus status={status} />,
            amount: formatMinorAmount(outstandingMinor, i.currency),
            amountNote: `${formatMinorAmount(allocatedMinor, i.currency)} of ${formatMinorAmount(i.amountMinor, i.currency)} paid`,
            action: step && <StepButton step={step} stay size="sm" variant="secondary" />,
          }
        })}
        empty={{ title: "No invoices for this company" }}
      >
        <BdCursorPager
          total={own.total}
          shown={own.rows.length}
          prevCursor={own.prevCursor}
          nextCursor={own.nextCursor}
          params={sp}
          path={path}
        />
      </BdList>
      {(unapplied.rows.length > 0 || unapplied.hasPrev) && (
        <BdCard title="Money not on an invoice yet" action={access.can.finance && <BdLink href="/dashboard/payments">Payments</BdLink>}>
          <BdTable
            head={["Received", "Reference", "Left over"]}
            right={1}
            rows={unapplied.rows.map((x) => ({
              id: x.payment.id,
              cells: [formatDate(x.payment.paymentDate), x.payment.reference ?? "No reference", formatMinorAmount(x.unallocatedMinor, x.payment.currency)],
            }))}
          />
          <BdCursorPager
            total={unapplied.total}
            shown={unapplied.rows.length}
            prevCursor={unapplied.prevCursor}
            nextCursor={unapplied.nextCursor}
            params={sp}
            path={path}
            cursorParam="ucursor"
          />
        </BdCard>
      )}
    </BdPage>
  )
}
