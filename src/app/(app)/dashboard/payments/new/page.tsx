import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import { PaymentForm } from "@/components/business-development/payment-form"
import { BdPage } from "@/components/business-development/bd-page"
import { BdArchivedNotice, BdCard, BdLink, str } from "@/components/business-development/shared"
import { bdAccess } from "@/lib/business-development/access"
import { companyDetail, paymentDefaults } from "@/lib/business-development/service"
import { requireAreaPage } from "@/lib/session"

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
  const [access, defaults, detail] = await Promise.all([
    bdAccess(user),
    paymentDefaults(companyId || undefined),
    companyId ? companyDetail(companyId) : null,
  ])
  const archivedAt = detail?.archive.archivedAt ?? null
  return (
    <BdPage title="Record payment" subtitle={detail?.company.name ?? "Money you received"} access={access} section="/dashboard/payments" payFrom={null}>
      <BdArchivedNotice archivedAt={archivedAt} label="company" />
      {companyId && (!detail || archivedAt) ? (
        <BdLink href="/dashboard/payments/new">Choose who paid</BdLink>
      ) : (
        <BdCard title="Payment details">
          {/* Next keeps this page mounted between visits: without the key the form would still hold the invoice opened before. */}
          <PaymentForm
            key={`${companyId}:${preselect}`}
            defaults={defaults}
            company={detail ? { id: companyId, name: detail.company.name } : undefined}
            invoiceId={preselect}
            cancelHref="/dashboard/payments"
          />
        </BdCard>
      )}
    </BdPage>
  )
}
