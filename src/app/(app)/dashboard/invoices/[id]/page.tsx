import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { notFound } from "next/navigation"
import { DownloadIcon, ExternalLinkIcon } from "lucide-react"
import {
  BdArchivedNotice,
  BdCard,
  BdError,
  BdLink,
  BdPage,
  BdSaved,
  buttonClass,
  money,
  secondaryButtonClass,
  str,
  tableClass,
} from "@/components/business-development/shared"
import { BdArchiveAction } from "@/components/business-development/archive-action"
import { invoiceDetail, invoiceDocument } from "@/lib/business-development/service"
import { InvoicePreview } from "@/lib/business-development/invoice-pdf"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { InvoiceEditForm } from "./invoice-edit-form"
import { formatDate, formatDateTime } from "@/lib/dates"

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
  const [d, doc] = await Promise.all([invoiceDetail(id), invoiceDocument(id)])
  if (!d || !doc) notFound()
  const i = d.invoice
  return (
    <BdPage title={`Invoice ${i.invoiceNumber}`} subtitle={`${d.company.name} · ${d.status}`}>
      <BdSaved saved={sp.saved} />
      <BdArchivedNotice archivedAt={d.archive.archivedAt} label="invoice" />
      <BdError message={str(sp.error) || undefined} />
      <div className="flex flex-wrap items-center gap-3">
        <BdLink href="/dashboard/invoices">← Invoices</BdLink>
        <BdLink href={`/dashboard/work/${d.work.id}`}>{`Work order ${d.work.orderNumber}`}</BdLink>
        <BdLink href={`/dashboard/companies/${d.company.id}/balance`}>Company balance</BdLink>
        <a
          className={`${secondaryButtonClass} gap-2`}
          href={`/api/business-development/invoices/${i.id}/pdf?inline=1`}
          target="_blank"
          rel="noopener"
        >
          <ExternalLinkIcon className="size-4" aria-hidden />
          View PDF
        </a>
        <a
          className={`${buttonClass} gap-2`}
          href={`/api/business-development/invoices/${i.id}/pdf`}
          download
          data-testid="invoice-download-pdf"
        >
          <DownloadIcon className="size-4" aria-hidden />
          Download PDF
        </a>
        {can(user.role, "bd:finance") && !d.archive.archivedAt && d.outstandingMinor > 0 && (
          <Link className={buttonClass} href={`/dashboard/payments/new?company=${d.company.id}&invoice=${i.id}`}>
            Record payment
          </Link>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <BdCard title="Balance">
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between">
              <dt>Invoice date</dt>
              <dd>{formatDate(i.invoiceDate)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Due date</dt>
              <dd>{formatDate(i.dueDate)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Invoiced</dt>
              <dd>{money(i.amountMinor, i.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Paid (net of reversals)</dt>
              <dd>{money(d.allocatedMinor, i.currency)}</dd>
            </div>
            <div className="flex justify-between border-t pt-2 font-semibold">
              <dt>Outstanding</dt>
              <dd data-testid="invoice-outstanding">{money(d.outstandingMinor, i.currency)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Status</dt>
              <dd>{d.status}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">
            {d.allocations.length
              ? "Payments have been allocated, so this invoice is final. Payment corrections are recorded as reversals, never as edits or deletions."
              : "This invoice can be corrected until a payment is allocated. Every change is recorded in the audit log."}
          </p>
        </BdCard>
        <BdCard title="Payment history">
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Recorded</th>
                  <th>Payment date</th>
                  <th>Reference</th>
                  <th>Entry</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.allocations.map(({ allocation: a, payment: p }) => (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap">{formatDateTime(a.createdAt)}</td>
                    <td>{formatDate(p.paymentDate)}</td>
                    <td>{p.reference ?? "—"}</td>
                    <td>{a.reversesAllocationId ? "Reversal" : "Allocation"}{p.archivedAt ? " (archived)" : ""}</td>
                    <td className={`text-right ${a.reversesAllocationId ? "text-destructive" : ""}`}>
                      {a.reversesAllocationId ? "− " : ""}
                      {money(a.amountMinor, i.currency)}
                    </td>
                  </tr>
                ))}
                {!d.allocations.length && (
                  <tr>
                    <td colSpan={5} className="py-5 text-center text-muted-foreground">
                      No payments allocated yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </BdCard>
      </div>
      {can(user.role, "bd:finance") && !d.archive.archivedAt && !d.allocations.length && (
        <BdCard title="Edit invoice">
          <details>
            <summary className="cursor-pointer text-sm font-medium text-primary">Correct number, dates or amount</summary>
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
            />
          </details>
        </BdCard>
      )}
      {[doc.issuer.bankName, doc.issuer.accountName, doc.issuer.accountNumber, doc.issuer.ifsc, doc.issuer.branch, doc.issuer.upiId].some(
        (v) => v?.trim(),
      ) && (
        <BdCard title="Payment information (bank details)">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            {(
              [
                ["Bank", doc.issuer.bankName],
                ["Account name", doc.issuer.accountName],
                ["Account number", doc.issuer.accountNumber],
                ["IFSC", doc.issuer.ifsc],
                ["Branch", doc.issuer.branch],
                ["UPI", doc.issuer.upiId],
              ] as const
            )
              .filter(([, v]) => v?.trim())
              .map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="font-medium">{v.trim()}</dd>
                </div>
              ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">These details are printed on the invoice PDF for the client to pay into.</p>
        </BdCard>
      )}
      <BdCard title="Invoice preview">
        <p className="mb-4 text-xs text-muted-foreground">
          Exactly what the client receives. Sender, logo and bank details come from Administration → Settings → Invoice details.
        </p>
        <div className="rounded-lg bg-muted/50 p-4 sm:p-6">
          <InvoicePreview doc={doc} />
        </div>
      </BdCard>
      {(can(user.role, "records:archive") || d.archive.archivedAt) && (
        <BdCard title="Archive">
          <BdArchiveAction
            kind="invoice"
            id={id}
            title={`Archive invoice ${i.invoiceNumber}?`}
            description="This archives only this invoice. It leaves every list, total and report, and payments allocated to it stop counting toward its balance (the payments themselves stay, now unapplied). Nothing is deleted."
            schemaReady={d.archive.schemaReady}
            archivedAt={d.archive.archivedAt}
            archiveReason={d.archive.archiveReason}
          />
        </BdCard>
      )}
    </BdPage>
  )
}
