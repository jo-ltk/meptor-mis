import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { notFound } from "next/navigation"
import { DownloadIcon } from "lucide-react"
import { DealTrack } from "@/components/business-development/deal-track"
import { BdPage } from "@/components/business-development/bd-page"
import { BdArchivedNotice, BdArchiveSection, BdCard, BdFacts, BdLink, BdSaved, BdTable, money } from "@/components/business-development/shared"
import { OpenOnArrival } from "@/components/business-development/steps"
import { Disclosure } from "@/components/sdk/disclosure"
import { Button } from "@/components/ui/button"
import { bdAccess } from "@/lib/business-development/access"
import { quotationStep } from "@/lib/business-development/next-step"
import { dealTrack, quotationDetail } from "@/lib/business-development/service"
import { formatDate, formatDateTime } from "@/lib/dates"
import { requireAreaPage } from "@/lib/session"
import { QuotationHistoryPending, QuotationNextStep, QuotationStatus } from "../quotation-status"
import { ClientSaidNo } from "./quotation-decision-form"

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
  const [access, d] = await Promise.all([bdAccess(user), quotationDetail(id)])
  if (!d) notFound()
  const q = d.quote,
    active = !d.archive.archivedAt,
    decide = active && access.can.manage && (q.status === "Draft" || q.status === "Sent")
  const track = await dealTrack(q.enquiryId)
  const answer = decide && sp.open === "answer" ? quotationStep({ id: q.id, number: q.quoteNumber, status: q.status }, access.can) : null
  const extras = d.items.some((i) => i.discountMinor || i.taxRateBp)
  return (
    <BdPage
      title={q.quoteNumber}
      subtitle={
        <>
          {d.company.name} · <QuotationStatus quotationId={q.id} status={q.status} /> · {money(q.amountMinor, q.currency)}
        </>
      }
      access={access}
      section="/dashboard/quotations"
      action={
        <Button
          variant="outline"
          nativeButton={false}
          render={<a href={`/api/business-development/quotations/${q.id}/pdf`} download data-testid="quotation-download-pdf" />}
        >
          <DownloadIcon />
          Download PDF
        </Button>
      }
    >
      <BdSaved saved={sp.saved} />
      {answer?.kind === "accept" && <OpenOnArrival what={{ step: answer }} />}
      <BdArchivedNotice archivedAt={d.archive.archivedAt} label="quotation" />
      <DealTrack track={track} here="quotation" can={access.can} step={active ? undefined : null}>
        {decide ? <QuotationNextStep id={q.id} number={q.quoteNumber} status={q.status} can={access.can} /> : undefined}
      </DealTrack>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <BdCard title="Items">
          {d.items.length ? (
            <BdTable
              head={["Description", "Qty", "Unit price", ...(extras ? ["Discount", "Tax"] : []), "Total"]}
              right={extras ? 5 : 3}
              rows={d.items.map((i) => ({
                id: i.id,
                cells: [
                  i.description,
                  qty(i.quantityMilli),
                  money(i.unitPriceMinor, q.currency),
                  ...(extras
                    ? [
                        i.discountMinor ? money(i.discountMinor, q.currency) : "—",
                        i.taxRateBp ? `${(i.taxRateBp / 100).toLocaleString("en-IN")}% · ${money(i.taxMinor, q.currency)}` : "—",
                      ]
                    : []),
                  <span key="t" className="font-medium">
                    {money(i.totalMinor, q.currency)}
                  </span>,
                ],
              }))}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Legacy single-amount quotation (created before itemised quotations): {q.description ?? "no description"}.
            </p>
          )}
          <dl className="mt-4 ml-auto grid max-w-xs gap-1 text-sm">
            {extras &&
              (
                [
                  ["Subtotal", money(q.subtotalMinor, q.currency)],
                  ["Discount", `− ${money(q.discountMinor, q.currency)}`],
                  ["Tax", money(q.taxMinor, q.currency)],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex justify-between">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            <div className="flex justify-between border-t pt-2 text-base font-medium">
              <dt>Total</dt>
              <dd>{money(q.amountMinor, q.currency)}</dd>
            </div>
          </dl>
        </BdCard>
        <BdCard title="Details" action={decide && <ClientSaidNo id={q.id} number={q.quoteNumber} status={q.status} />}>
          <BdFacts
            items={[
              ["Date", formatDate(q.quoteDate)],
              ["Valid until", q.validUntil && formatDate(q.validUntil)],
              ["Currency", q.currency],
              ["Scope and terms", q.description, true],
            ]}
          />
          <div className="mt-4 border-t border-border pt-3">
            <BdLink href={`/dashboard/companies/${d.company.id}`}>Open {d.company.name}</BdLink>
          </div>
        </BdCard>
      </div>
      <Disclosure title="Status history" summary="Who changed the status, and when">
        <BdTable
          head={["When", "From", "To", "By", "Reason"]}
          rows={d.history.map(({ h, actor }) => ({
            id: h.id,
            cells: [formatDateTime(h.changedAt), h.fromStatus ?? "Created manually", h.toStatus, actor ?? "—", h.reason ?? "—"],
          }))}
        />
        <QuotationHistoryPending quotationId={q.id} status={q.status} />
      </Disclosure>
      <BdArchiveSection
        allowed={access.archive}
        archive={d.archive}
        kind="quotation"
        id={id}
        title={`Archive quotation ${q.quoteNumber}?`}
        description="This archives the quotation AND its work order and that order's invoices, if any. They leave every list, total and report. Nothing is deleted — history and the audit trail are kept."
      />
    </BdPage>
  )
}
