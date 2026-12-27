import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { notFound } from "next/navigation"
import { DownloadIcon, ExternalLinkIcon, PencilIcon } from "lucide-react"
import { DealTrack } from "@/components/business-development/deal-track"
import { PopupButton } from "@/components/business-development/popup"
import { BdPage } from "@/components/business-development/bd-page"
import {
  BdArchivedNotice,
  BdArchiveSection,
  BdCard,
  BdFacts,
  BdLink,
  BdSaved,
  BdTable,
  money,
} from "@/components/business-development/shared"
import { Disclosure } from "@/components/sdk/disclosure"
import { Button } from "@/components/ui/button"
import { bdAccess } from "@/lib/business-development/access"
import { InvoicePreview } from "@/lib/business-development/invoice-pdf"
import { OpenOnArrival } from "@/components/business-development/steps"
import { invoiceStep } from "@/lib/business-development/next-step"
import { dealTrack, invoiceView } from "@/lib/business-development/service"
import { formatDate, formatDateTime } from "@/lib/dates"
import { requireAreaPage } from "@/lib/session"
import { InvoiceEditForm } from "./invoice-edit-form"

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Invoice" }
export default function InvoicePage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="detail" />}>
      <Content params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ params, searchParams }: Props) {
  const [{ id }, sp, user] = await Promise.all([params, searchParams, requireAreaPage("bd-invoices", "bd:view")])
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [access, view] = await Promise.all([bdAccess(user), invoiceView(id)])
  if (!view) notFound()
  const { detail: d, doc } = view
  const i = d.invoice,
    pdf = `/api/business-development/invoices/${i.id}/pdf`
  const track = await dealTrack(d.work.enquiryId)
  const step =
    !d.archive.archivedAt && d.outstandingMinor > 0
      ? (invoiceStep({ id, companyId: d.company.id, number: i.invoiceNumber, outstandingMinor: d.outstandingMinor }, access.can) ??
        undefined)
      : d.archive.archivedAt
        ? null
        : undefined
  const { issuer } = doc
  const bank = (
    [
      ["Bank", issuer.bankName],
      ["Account name", issuer.accountName],
      ["Account number", issuer.accountNumber],
      ["IFSC", issuer.ifsc],
      ["Branch", issuer.branch],
      ["UPI", issuer.upiId],
    ] as const
  ).filter(([, v]) => v?.trim())
  return (
    <BdPage
      title={`Invoice ${i.invoiceNumber}`}
      subtitle={`${d.company.name} · ${d.status}`}
      access={access}
      section="/dashboard/invoices"
      payFrom={d.archive.archivedAt ? null : { id: d.company.id, name: d.company.name }}
      action={
        <Button variant="outline" nativeButton={false} render={<a href={pdf} download data-testid="invoice-download-pdf" />}>
          <DownloadIcon />
          Download PDF
        </Button>
      }
    >
      <BdSaved saved={sp.saved} />
      {sp.open === "payment" && step && <OpenOnArrival what={{ step }} />}
      <BdArchivedNotice archivedAt={d.archive.archivedAt} label="invoice" />
      <DealTrack track={track} here="invoice" can={access.can} step={step} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <BdCard
          title="Balance"
          action={
            access.can.finance && !d.archive.archivedAt && !d.allocations.length && (
              <PopupButton
                label="Edit"
                icon={<PencilIcon />}
                buttonSize="sm"
                title="Correct number, dates or amount"
                description={i.invoiceNumber}
              >
                <InvoiceEditForm
                  invoice={{
                    id: i.id,
                    invoiceNumber: i.invoiceNumber,
                    amount: i.amountMinor / 100,
                    invoiceDate: i.invoiceDate,
                    dueDate: i.dueDate,
                    currency: i.currency,
                  }}
                  agreedAmount={money(d.work.agreedAmountMinor, d.work.currency)}
                  leftMinor={d.editableUpToMinor}
                />
              </PopupButton>
            )
          }
        >
          <BdFacts
            items={[
              [
                "Still to pay",
                <span key="o" data-testid="invoice-outstanding" className="text-kpi whitespace-nowrap">
                  {money(d.outstandingMinor, i.currency)}
                </span>,
                true,
              ],
              ["Invoiced", money(i.amountMinor, i.currency)],
              ["Paid", money(d.allocatedMinor, i.currency)],
              ["Invoice date", formatDate(i.invoiceDate)],
              ["Pay by", i.dueDate && formatDate(i.dueDate)],
              ["Status", d.status],
            ]}
          />
          <p className="mt-4 border-t border-border pt-3 text-caption text-muted-foreground">
            {d.allocations.length
              ? "Money was received, so this invoice is final. A wrong payment is reversed under Payments."
              : "This invoice can be corrected until money is received for it."}
          </p>
          <BdLink href={`/dashboard/companies/${d.company.id}/balance`}>Everything {d.company.name} owes</BdLink>
        </BdCard>
        <BdCard title="Payments received">
          <BdTable
            head={["Received", "Reference", "Entry", "Amount"]}
            right={1}
            empty="No payments yet."
            rows={d.allocations.map(({ allocation: a, payment: p }) => ({
              id: a.id,
              cells: [
                <span key="d" className="whitespace-nowrap">
                  {formatDate(p.paymentDate)}
                  <small className="block text-muted-foreground">Recorded {formatDateTime(a.createdAt)}</small>
                </span>,
                p.reference ?? "—",
                `${a.reversesAllocationId ? "Reversal" : "Payment"}${p.archivedAt ? " (archived)" : ""}`,
                <span key="a" className={a.reversesAllocationId ? "text-destructive" : undefined}>
                  {a.reversesAllocationId ? "− " : ""}
                  {money(a.amountMinor, i.currency)}
                </span>,
              ],
            }))}
          />
        </BdCard>
      </div>
      <BdCard
        title="What the client receives"
        action={
          <Button variant="outline" size="sm" nativeButton={false} render={<a href={`${pdf}?inline=1`} target="_blank" rel="noopener" />}>
            <ExternalLinkIcon />
            View PDF
          </Button>
        }
      >
        <p className="mb-4 text-xs text-muted-foreground">
          Sender, logo and bank details come from Administration → Settings → Invoice details.
        </p>
        <div className="rounded-lg bg-muted/50 p-4 sm:p-6">
          <InvoicePreview doc={doc} />
        </div>
      </BdCard>
      {bank.length > 0 && (
        <Disclosure title="Bank details" summary="Printed on the invoice for the client to pay into">
          <BdFacts items={bank.map(([k, v]) => [k, v.trim()] as const)} />
        </Disclosure>
      )}
      <BdArchiveSection
        allowed={access.archive}
        archive={d.archive}
        kind="invoice"
        id={id}
        title={`Archive invoice ${i.invoiceNumber}?`}
        description="This archives only this invoice. It leaves every list, total and report, and payments allocated to it stop counting toward its balance (the payments themselves stay, now unapplied). Nothing is deleted."
      />
    </BdPage>
  )
}
