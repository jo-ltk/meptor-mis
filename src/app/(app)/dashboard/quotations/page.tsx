import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { BdList, statusTabs } from "@/components/business-development/bd-list"
import { BdPage } from "@/components/business-development/bd-page"
import { BdAddAction, BdCursorPager, BdIntentHint, BdSaved, money, str } from "@/components/business-development/shared"
import { bdAccess } from "@/lib/business-development/access"
import { QUOTATION_STATUSES } from "@/lib/business-development/rules"
import { quotePage } from "@/lib/business-development/service"
import { formatDate } from "@/lib/dates"
import { requireAreaPage } from "@/lib/session"
import { QuotationStatus, QuotationStepButton } from "./quotation-status"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Quotations" }
export default function QuotationsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

const PATH = "/dashboard/quotations"

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-quotations", "bd:view")])
  const status = (QUOTATION_STATUSES as readonly string[]).includes(str(sp.status)) ? str(sp.status) : ""
  const q = str(sp.q).trim()
  const [access, result] = await Promise.all([bdAccess(user), quotePage({ search: q || undefined, status: status || undefined, cursor: str(sp.cursor) || undefined })])
  const canAdd = access.can.manage && access.tabs.some((t) => t.href === "/dashboard/enquiries")
  return (
    <BdPage
      title="Quotations"
      subtitle="The prices you gave, and what the client said"
      access={access}
      section={PATH}
      action={canAdd ? <BdAddAction href="/dashboard/enquiries?intent=quotation">New quotation</BdAddAction> : undefined}
    >
      {str(sp.intent) === "work" && (
        <BdIntentHint>
          Work starts when the client says yes. Find the quotation and press <strong>Client said yes</strong>.
        </BdIntentHint>
      )}
      <BdSaved saved={sp.saved} />
      <BdList
        label="Quotations"
        tabs={{ value: status, items: statusTabs(PATH, QUOTATION_STATUSES, q) }}
        search={{ label: "Search quotations", placeholder: "Search company or quotation number", value: q }}
        rows={result.rows.map(({ quote: q, company }) => ({
          id: q.id,
          href: `${PATH}/${q.id}`,
          title: company.name,
          sub: q.quoteNumber,
          facts: [formatDate(q.quoteDate), q.validUntil && `Valid until ${formatDate(q.validUntil)}`],
          status: <QuotationStatus quotationId={q.id} status={q.status} badge />,
          amount: money(q.amountMinor, q.currency),
          action: <QuotationStepButton id={q.id} number={q.quoteNumber} status={q.status} can={access.can} />,
        }))}
        empty={
          q
            ? { title: "No match", description: "No quotations match this search." }
            : status || str(sp.cursor)
            ? { title: "No quotations here", description: "No quotations match this filter." }
            : { title: "No quotations yet", description: "Open an enquiry and press Make quotation." }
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
