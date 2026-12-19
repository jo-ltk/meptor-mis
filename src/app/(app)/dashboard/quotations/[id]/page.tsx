import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BdCard, BdError, BdLink, BdPage, BdSaved, buttonClass, money, str, tableClass } from "@/components/business-development/shared"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { SubmitButton } from "@/components/business-development/form-controls"
import { quotationDetail } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { decideQuotationAction } from "../../business-development/actions"
import { QuotationDecisionForm } from "./quotation-decision-form"

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Quotation" }
export default function QuotationPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  )
}

const qty = (milli: number) => (milli / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 })

async function Content({ params, searchParams }: Props) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, requireAreaPage("bd-quotations", "bd:view")])
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d = await quotationDetail(id)
  if (!d) notFound()
  const q = d.quote,
    open = q.status === "Draft" || q.status === "Sent",
    manage = can(user.role, "bd:manage")
  return (
    <BdPage title={q.quoteNumber} subtitle={`${d.company.name} · ${q.status} · ${money(q.amountMinor, q.currency)}`}>
      <BdError message={str(sp.error) || undefined} />
      <BdSaved saved={sp.saved} />
      <div className="flex flex-wrap gap-3">
        <BdLink href="/dashboard/quotations">← Quotations</BdLink>
        <BdLink href={`/dashboard/enquiries/${q.enquiryId}`}>Enquiry</BdLink>
        <BdLink href={`/dashboard/companies/${d.company.id}`}>Company</BdLink>
        {d.work && <BdLink href={`/dashboard/work/${d.work.id}`}>Work order {d.work.orderNumber}</BdLink>}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <div className="grid content-start gap-4">
          <BdCard title="Items">
            {d.items.length ? (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Description</th>
                      <th className="text-right">Qty</th>
                      <th className="text-right">Unit price</th>
                      <th className="text-right">Discount</th>
                      <th className="text-right">Tax</th>
                      <th className="text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((i) => (
                      <tr key={i.id}>
                        <td>{i.lineNo}</td>
                        <td>{i.description}</td>
                        <td className="text-right">{qty(i.quantityMilli)}</td>
                        <td className="text-right">{money(i.unitPriceMinor, q.currency)}</td>
                        <td className="text-right">{i.discountMinor ? money(i.discountMinor, q.currency) : "—"}</td>
                        <td className="text-right">
                          {i.taxRateBp ? `${(i.taxRateBp / 100).toLocaleString("en-IN")}% · ${money(i.taxMinor, q.currency)}` : "—"}
                        </td>
                        <td className="text-right font-medium">{money(i.totalMinor, q.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Legacy single-amount quotation (created before itemised quotations): {q.description ?? "no description"}.
              </p>
            )}
            <dl className="ml-auto mt-4 grid max-w-xs gap-1 text-sm">
              <div className="flex justify-between">
                <dt>Subtotal</dt>
                <dd>{money(q.subtotalMinor, q.currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Discount</dt>
                <dd>− {money(q.discountMinor, q.currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Tax</dt>
                <dd>{money(q.taxMinor, q.currency)}</dd>
              </div>
              <div className="flex justify-between border-t pt-1 font-semibold">
                <dt>Grand total</dt>
                <dd>{money(q.amountMinor, q.currency)}</dd>
              </div>
            </dl>
          </BdCard>
          <BdCard title="Status history">
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>From</th>
                    <th>To</th>
                    <th>By</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {d.history.map(({ h, actor }) => (
                    <tr key={h.id}>
                      <td className="whitespace-nowrap">{h.changedAt.toISOString().replace("T", " ").slice(0, 16)} UTC</td>
                      <td>{h.fromStatus ?? "—"}</td>
                      <td>{h.toStatus}</td>
                      <td>{actor ?? "—"}</td>
                      <td>{h.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </BdCard>
        </div>
        <div className="grid content-start gap-4">
          <BdCard title="Quotation">
            <dl className="grid gap-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Date</dt>
                <dd>{q.quoteDate}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Valid until</dt>
                <dd>{q.validUntil ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Currency</dt>
                <dd>{q.currency}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Scope / terms</dt>
                <dd className="whitespace-pre-wrap">{q.description ?? "—"}</dd>
              </div>
            </dl>
          </BdCard>
          {manage && open && (
            <BdCard title="Decision">
              <div className="grid gap-4">
                {q.status === "Draft" && (
                  <form action={decideQuotationAction}>
                    <input type="hidden" name="quotationId" value={q.id} />
                    <input type="hidden" name="back" value="detail" />
                    <input type="hidden" name="status" value="Sent" />
                    <SubmitButton className={buttonClass} confirm="Mark this quotation as sent?">
                      Mark as sent
                    </SubmitButton>
                  </form>
                )}
                {q.status === "Sent" && (
                  <form action={decideQuotationAction}>
                    <input type="hidden" name="quotationId" value={q.id} />
                    <input type="hidden" name="back" value="detail" />
                    <input type="hidden" name="status" value="Accepted" />
                    <SubmitButton className={buttonClass} confirm="Accept this quotation? A work order is created once.">
                      Accept and create work order
                    </SubmitButton>
                  </form>
                )}
                <QuotationDecisionForm id={q.id} canExpire={q.status === "Sent"} />
              </div>
            </BdCard>
          )}
          {!open && (
            <p className="text-sm text-muted-foreground">
              This quotation is {q.status.toLowerCase()} and can no longer change.{" "}
              <Link className="text-primary hover:underline" href={`/dashboard/enquiries/${q.enquiryId}`}>
                Create a new quotation
              </Link>{" "}
              from the enquiry if needed.
            </p>
          )}
        </div>
      </div>
      {(can(user.role, "records:archive") || d.archive.archivedAt) && (
        <BdCard title="Archive">
          <BdArchiveAction
            kind="quotation"
            id={id}
            title={`Archive quotation ${q.quoteNumber}?`}
            description="This archives the quotation AND its work order and that order's invoices, if any. They leave every list, total and report. Nothing is deleted — history and the audit trail are kept."
            schemaReady={d.archive.schemaReady}
            archivedAt={d.archive.archivedAt}
            archiveReason={d.archive.archiveReason}
          />
        </BdCard>
      )}
    </BdPage>
  )
}
