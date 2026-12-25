import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdList, BdStatus, statusTabs } from "@/components/business-development/bd-list"
import { BdAddAction, BdCursorPager, BdPage, BdSaved, money, str } from "@/components/business-development/shared"
import { StepButton } from "@/components/business-development/steps"
import { bdAccess } from "@/lib/business-development/access"
import { invoiceStep } from "@/lib/business-development/next-step"
import { invoicePage } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { requireAreaPage } from "@/lib/session"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Invoices" }
export default function InvoicesPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

const PATH = "/dashboard/invoices"
const STATUSES = ["Unpaid", "Outstanding", "Overdue", "Partially paid", "Paid"]

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-invoices", "bd:view")])
  const status = STATUSES.includes(str(sp.status)) ? str(sp.status) : ""
  const [access, result] = await Promise.all([bdAccess(user), invoicePage({ status: status || undefined, cursor: str(sp.cursor) || undefined })])
  const canAdd = access.can.finance && access.tabs.some((t) => t.href === "/dashboard/work")
  return (
    <BdPage
      title="Invoices"
      subtitle="What clients owe you"
      access={access}
      section={PATH}
      action={canAdd ? <BdAddAction href="/dashboard/work?intent=invoice">New invoice</BdAddAction> : undefined}
    >
      <BdSaved saved={sp.saved} />
      <BdList
        label="Invoices"
        tabs={{ value: status, items: statusTabs(PATH, STATUSES) }}
        rows={result.rows.map(({ invoice: i, company, status, allocatedMinor, outstandingMinor }) => {
          const step = invoiceStep({ id: i.id, companyId: company.id, number: i.invoiceNumber, outstandingMinor }, access.can)
          return {
            id: i.id,
            href: `${PATH}/${i.id}`,
            title: company.name,
            sub: i.invoiceNumber,
            facts: [formatDate(i.invoiceDate), i.dueDate && outstandingMinor > 0 && `Pay by ${formatDate(i.dueDate)}`],
            status: <BdStatus status={status} />,
            amount: money(outstandingMinor > 0 ? outstandingMinor : i.amountMinor, i.currency),
            amountNote:
              outstandingMinor <= 0
                ? "Received"
                : allocatedMinor > 0
                  ? `${money(allocatedMinor, i.currency)} of ${money(i.amountMinor, i.currency)} paid`
                  : "To collect",
            action: step && <StepButton step={step} size="sm" variant="secondary" />,
          }
        })}
        empty={
          status || str(sp.cursor)
            ? { title: "No invoices here", description: "No invoices with this status." }
            : { title: "No invoices yet", description: "Finish a job under Work, and its invoice is filled in for you." }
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
