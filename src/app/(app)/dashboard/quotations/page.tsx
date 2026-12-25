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
  BdIntentHint,
} from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { QUOTATION_STATUSES } from "@/lib/business-development/rules"
import { quotePage } from "@/lib/business-development/service"
import { decideQuotationAction } from "../business-development/actions"
import { MarkSentButton } from "./mark-sent-button"
import { QuotationStatus } from "./quotation-status"
import { requireAreaPage } from "@/lib/session"
import { can } from "@/lib/permissions"
import { isPartEnabledFor } from "@/lib/modules/access"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Quotations" }
export default function QuotationsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const [sp, user] = await Promise.all([searchParams, requireAreaPage("bd-quotations", "bd:view")])
  const status = (QUOTATION_STATUSES as readonly string[]).includes(str(sp.status)) ? str(sp.status) : ""
  const partEnabledPromise = can(user.role, "bd:manage") ? isPartEnabledFor(user, "bd-enquiries") : Promise.resolve(false)
  const result = await quotePage({ status: status || undefined, cursor: str(sp.cursor) || undefined })
  const actions = (quote: (typeof result.rows)[number]["quote"]) =>
    can(user.role, "bd:manage") && (quote.status === "Draft" || quote.status === "Sent") ? (
      <div className="flex flex-wrap gap-2">
        {quote.status === "Draft" ? (
          <MarkSentButton quotationId={quote.id} quoteNumber={quote.quoteNumber} className={buttonClass} />
        ) : (
          <form action={decideQuotationAction}>
            <input type="hidden" name="quotationId" value={quote.id} />
            <input type="hidden" name="status" value="Accepted" />
            <SubmitButton className={buttonClass} confirm={`Accept quotation ${quote.quoteNumber}? This creates a work order.`}>
              Accepted
            </SubmitButton>
          </form>
        )}
        <Link className="self-center text-sm text-primary hover:underline" href={`/dashboard/quotations/${quote.id}`}>
          Reject / expire…
        </Link>
      </div>
    ) : (
      <Link className="text-primary hover:underline" href={`/dashboard/quotations/${quote.id}`}>
        View
      </Link>
    )
  const canAdd = can(user.role, "bd:manage") && (await partEnabledPromise)
  return (
    <BdPage
      title="Quotations"
      subtitle="Drafts, decisions, and accepted work"
      action={canAdd ? <BdAddAction href="/dashboard/enquiries?intent=quotation">New quotation</BdAddAction> : undefined}
    >
      {str(sp.intent) === "work" && (
        <BdIntentHint>
          A work order is created when a quotation is accepted. Open the quotation and choose <strong>Accept</strong>.
        </BdIntentHint>
      )}
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      <BdCard title="Quotation register">
        <form className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:flex-wrap" method="get">
          <AppDropdown
            className="max-w-xs"
            name="status"
            aria-label="Status"
            defaultValue={status}
            options={[{ value: "", label: "All statuses" }, ...QUOTATION_STATUSES.map((x) => ({ value: x, label: x }))]}
          />
          <button className={buttonClass}>Filter</button>
        </form>
        <ul className="divide-y divide-border sm:hidden" aria-label="Quotations">
          {result.rows.map(({ quote, company }) => (
            <li key={quote.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link className="font-medium text-primary" href={`/dashboard/quotations/${quote.id}`}>
                    {quote.quoteNumber}
                  </Link>
                  <Link className="block truncate text-sm" href={`/dashboard/companies/${company.id}`}>
                    {company.name}
                  </Link>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-semibold tabular-nums">{money(quote.amountMinor, quote.currency)}</p>
                  <p className="text-xs text-muted-foreground"><QuotationStatus quotationId={quote.id} status={quote.status} /></p>
                </div>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {formatDate(quote.quoteDate)}
                {quote.validUntil && ` · valid until ${formatDate(quote.validUntil)}`}
              </p>
              <div className="mt-2">{actions(quote)}</div>
            </li>
          ))}
          {!result.rows.length && <li className="py-8 text-center text-muted-foreground">{status || str(sp.cursor) ? "No quotations match this filter." : "No quotations yet. Open an enquiry to create one."}</li>}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Number</th>
                <th>Company</th>
                <th>Date</th>
                <th>Total</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map(({ quote, company }) => (
                <tr key={quote.id}>
                  <td>
                    <Link className="text-primary hover:underline" href={`/dashboard/quotations/${quote.id}`}>
                      {quote.quoteNumber}
                    </Link>
                  </td>
                  <td>
                    <Link className="text-primary hover:underline" href={`/dashboard/companies/${company.id}`}>
                      {company.name}
                    </Link>
                  </td>
                  <td>
                    {formatDate(quote.quoteDate)}
                    {quote.validUntil && <small className="block text-muted-foreground">Valid until {formatDate(quote.validUntil)}</small>}
                  </td>
                  <td>{money(quote.amountMinor, quote.currency)}</td>
                  <td><QuotationStatus quotationId={quote.id} status={quote.status} /></td>
                  <td>{actions(quote)}</td>
                </tr>
              ))}
              {!result.rows.length && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-muted-foreground">
                    {status || str(sp.cursor) ? "No quotations match this filter." : "No quotations yet. Open an enquiry to create one."}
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
          path="/dashboard/quotations"
        />
      </BdCard>
    </BdPage>
  )
}
