import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { BdArchivedNotice, BdCard, BdError, BdPage, buttonClass, inputClass, money, str } from "@/components/business-development/shared"
import { companyDetail, invoicePage, listCompanies } from "@/lib/business-development/service"
import { getSettings } from "@/lib/settings"
import { requireAreaPage } from "@/lib/session"
import { organisationPageData } from "@/lib/organisation-context"
import { PaymentForm } from "./payment-form"

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> }
export const metadata = { title: "Business Development · Record payment" }
export default function NewPaymentPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton variant="form" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const user = await requireAreaPage("bd-invoices", "bd:finance")
  const sp = await searchParams,
    companyId = /^[0-9a-f-]{36}$/i.test(str(sp.company)) ? str(sp.company) : "",
    preselect = str(sp.invoice)
  const settings = await organisationPageData("payment-form", user, [], () => getSettings())
  if (!companyId) {
    const q = str(sp.q),
      companies = await listCompanies(q)
    return (
      <BdPage title="Record payment" subtitle="Step 1 · choose the paying company">
        <BdError message={str(sp.error) || undefined} />
        <BdCard title="Company">
          <form method="get" className="mb-4 flex gap-2">
            <LiveSearchInput className={inputClass} aria-label="Search company" placeholder="Search company" defaultValue={q} />
            <button className={buttonClass}>Search</button>
          </form>
          <ul className="grid gap-2 text-sm">
            {companies.map((c) => (
              <li key={c.id}>
                <Link className="text-primary hover:underline" href={`/dashboard/payments/new?company=${c.id}`}>
                  {c.name}
                </Link>
                {c.email ? <span className="text-muted-foreground"> · {c.email}</span> : null}
              </li>
            ))}
            {!companies.length && <li className="text-muted-foreground">No companies found.</li>}
          </ul>
          {companies.length >= 100 && (
            <p className="mt-3 text-xs text-muted-foreground">Showing the first 100 matches — refine the search.</p>
          )}
        </BdCard>
      </BdPage>
    )
  }
  const [detail, invoices] = await Promise.all([companyDetail(companyId), invoicePage({ companyId, status: "Unpaid" })])
  if (!detail)
    return (
      <BdPage title="Record payment">
        <BdError message="Company not found." />
      </BdPage>
    )
  if (detail.archive.archivedAt)
    return (
      <BdPage title="Record payment" subtitle={detail.company.name}>
        <BdArchivedNotice archivedAt={detail.archive.archivedAt} label="company" />
        <Link className="text-primary hover:underline" href={`/dashboard/companies/${companyId}`}>
          ← Company
        </Link>
      </BdPage>
    )
  return (
    <BdPage title="Record payment" subtitle={`${detail.company.name} · only allocated amounts count as collected income`}>
      <BdCard title="Payment details">
        {/* Keyed by what it was opened for: Next keeps this page mounted between visits, and the form would otherwise
            still hold the previously opened invoice (and amounts) when another invoice's link is used. */}
        <PaymentForm
          key={`${companyId}:${preselect}`}
          companyId={companyId}
          currencies={settings.currencies}
          baseCurrency={settings.baseCurrency}
          preselect={preselect}
          invoices={invoices.rows.map((x) => ({
            value: x.invoice.id,
            label: `${x.invoice.invoiceNumber} · ${x.invoice.currency} · outstanding ${money(x.outstandingMinor, x.invoice.currency)}`,
          }))}
        />
      </BdCard>
      <div className="flex gap-4">
        <Link className="text-primary hover:underline" href="/dashboard/payments">
          ← Payments
        </Link>
        <Link className="text-primary hover:underline" href={`/dashboard/companies/${companyId}/balance`}>
          Company balance
        </Link>
      </div>
    </BdPage>
  )
}
