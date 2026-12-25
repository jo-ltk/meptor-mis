import { Suspense } from "react"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import type { BdAccess } from "@/lib/business-development/access"
import { PayWhenOwed } from "./pay-when-owed"
import { RecordPaymentButton, StepHost } from "./steps"

const PAYMENTS = "/dashboard/payments"

/** Every Business Development page: the same header, the same tabs, and Record payment always in the same place. */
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
  const pay = access?.can.finance && payFrom !== null
  return (
    <PageContainer>
      <StepHost>
        <PageHero
          eyebrow="Business Development"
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
                    <RecordPaymentButton company={payFrom} />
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
