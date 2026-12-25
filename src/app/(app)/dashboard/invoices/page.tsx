import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdList, BdStatus, statusTabs } from "@/components/business-development/bd-list"
import { BdPage } from "@/components/business-development/bd-page"
import { BdAddAction, BdCursorPager, BdSaved, money, str } from "@/components/business-development/shared"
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
const TABS = ["Unpaid", "Overdue", "Paid"]
const TAB_LABELS = { Unpaid: "To collect", Overdue: "Late" }
/** Not on a tab of their own, but links from elsewhere still open them. */
const OTHER_STATUSES = ["Outstanding", "Partially paid"]

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-invoices", "bd:view")])
  const status = [...TABS, ...OTHER_STATUSES].includes(str(sp.status)) ? str(sp.status) : ""
  // A linked status without a tab gets one while it is open, so the page says what it shows.
  const tabs = OTHER_STATUSES.includes(status) ? [...TABS, status] : TABS
  const q = str(sp.q).trim()
  const [access, result] = await Promise.all([bdAccess(user), invoicePage({ search: q || undefined, status: status || undefined, cursor: str(sp.cursor) || undefined })])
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
        tabs={{ value: status, items: statusTabs(PATH, tabs, q, TAB_LABELS) }}
        search={{ label: "Search invoices", placeholder: "Search company or invoice number", value: q }}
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
          q
            ? { title: "No match", description: "No invoices match this search." }
            : status || str(sp.cursor)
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
