import { Suspense } from "react"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import type { BdAccess } from "@/lib/business-development/access"
import { PayWhenOwed } from "./pay-when-owed"
import { RecordPaymentButton, StepHost } from "./steps"

const PAYMENTS = "/dashboard/payments"
/** Money pages: Record payment in the header once an invoice is unpaid (Payments always, for advances). */
const MONEY_SECTIONS = new Set([PAYMENTS, "/dashboard/invoices", "/dashboard/business-development"])
/** A company's own pages: Record payment only for that company, once it owes. */
const COMPANY_SECTIONS = new Set(["/dashboard/companies", "/dashboard/invoices"])

/** Every Business Development page: the same header and tabs. Record payment only on money pages, never on Quotations/Enquiries/Work/settings. */
export function BdPage({
  title,
  subtitle,
  action,
  access,
  section,
  payFrom,
  children,
}: {
  title: string
  subtitle?: React.ReactNode
  action?: React.ReactNode
  /** From bdAccess(): the tabs, and whether money may be recorded. */
  access?: BdAccess
  /** The tab this page belongs to. */
  section?: string
  /** Record payment opens for this company, once it has an unpaid invoice. Null: not here (archived, or the page is that form). */
  payFrom?: { id: string; name: string } | null
  children: React.ReactNode
}) {
  const tabs = access?.tabs.map((t) => ({ ...t, active: t.href === section }))
  const pay =
    access?.can.finance && payFrom !== null && (MONEY_SECTIONS.has(section ?? "") || (!!payFrom && COMPANY_SECTIONS.has(section ?? "")))
  return (
    <PageContainer>
      <StepHost>
        <PageHero
          // Its name is in the top bar of a phone already, unless this is one record.
          phoneBar={section === "/dashboard/business-development" || !!access?.tabs.some((t) => t.label === title)}
          title={title}
          subtitle={subtitle}
          tabs={tabs}
          tabsLabel="Business Development"
          action={
            action || pay ? (
              <>
                {pay &&
                  // The Payments page always offers it: money can also come in before any invoice, as an advance.
                  (section === PAYMENTS ? (
                    <RecordPaymentButton />
                  ) : (
                    <Suspense fallback={null}>
                      <PayWhenOwed company={payFrom} />
                    </Suspense>
                  ))}
                {action}
              </>
            ) : undefined
          }
        />
        {children}
      </StepHost>
    </PageContainer>
  )
}
