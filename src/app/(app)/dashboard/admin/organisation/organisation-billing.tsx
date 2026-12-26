"use client"

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { formatDate, formatDateTime } from "@/lib/dates"
import { numberFormat } from "@/lib/intl"
import type { KeysetPage } from "@/lib/pagination"
import { apiQuery, BILLING_FRESH_MS, PLAN_CATALOGUE_FRESH_MS } from "@/lib/query/api"

type Invoice = {
  id: string
  invoiceNumber: string
  status: string
  totalMinor: number
  currency: string
  dueDate: string | null
  periodStart: string | null
  periodEnd: string | null
  createdAt: string
}

type Payment = {
  id: string
  amountMinor: number
  currency: string
  status: string
  paymentMethod: string | null
  failureReason: string | null
  createdAt: string
}

type Subscription = {
  id: string
  planId: string
  status: string
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  features?: Record<string, boolean | number | string>
}

type Plan = { id: string; code?: string; name?: string }

type BillingHistoryResponse = {
  invoices: Invoice[]
  payments: Payment[]
  invoicePagination: Pick<KeysetPage<Invoice>, "nextCursor" | "prevCursor" | "hasNext" | "hasPrev" | "pageSize">
  paymentPagination: Pick<KeysetPage<Payment>, "nextCursor" | "prevCursor" | "hasNext" | "hasPrev" | "pageSize">
  error?: string
}
const BADGE = "inline-flex items-center rounded-full border border-border bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground"

function formatCurrency(amountMinor: number, currency: string) {
  try {
    return numberFormat({ style: "currency", currency }).format(amountMinor / 100)
  } catch {
    return `${(amountMinor / 100).toLocaleString("en-IN")} ${currency}`
  }
}

function statusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1)
}
/** "Plan and billing": not offered in this release (ORGANISATION_BILLING_TABS), so it is loaded only when that is switched on. */
export function OrganisationBilling() {
  // The keys are shared with Administration → Billing, so whichever screen is opened second shows the data at once.
  const queryClient = useQueryClient()
  const [historyCursors, setHistoryCursors] = useState<{ invoiceCursor: string | null; paymentCursor: string | null }>({
    invoiceCursor: null,
    paymentCursor: null,
  })
  const [pageError, setPageError] = useState<string | null>(null)
  const historyQuery = (c: typeof historyCursors) => ({
    ...apiQuery<BillingHistoryResponse>(
      "/organisations/current/billing/history",
      c.invoiceCursor || c.paymentCursor ? { invoiceCursor: c.invoiceCursor, paymentCursor: c.paymentCursor } : undefined,
    ),
    staleTime: BILLING_FRESH_MS,
  })
  const subscriptionQuery = useQuery({
    ...apiQuery<{ subscription?: Subscription | null }>("/organisations/current/billing/subscription"),
    staleTime: BILLING_FRESH_MS,
  })
  const plansQuery = useQuery({
    ...apiQuery<{ plans?: Plan[] }>("/organisations/current/billing/plans"),
    staleTime: PLAN_CATALOGUE_FRESH_MS,
  })
  const historyResult = useQuery({ ...historyQuery(historyCursors) })
  const billingLoading = subscriptionQuery.isPending || plansQuery.isPending || historyResult.isPending
  // Data, not status: a failed background re-check keeps what was shown and adds the error above it.
  const billingLoaded = subscriptionQuery.data !== undefined && plansQuery.data !== undefined && historyResult.data !== undefined
  const billingError = pageError ?? (subscriptionQuery.error ?? plansQuery.error ?? historyResult.error)?.message ?? null
  const subscription = subscriptionQuery.data?.subscription ?? null
  const plans = plansQuery.data?.plans ?? []
  const invoices = historyResult.data?.invoices ?? []
  const payments = historyResult.data?.payments ?? []
  const invoicePagination = historyResult.data?.invoicePagination ?? null
  const paymentPagination = historyResult.data?.paymentPagination ?? null

  /** Shows another history page only once it has loaded; on failure the current page stays with an error above it. */
  async function changeHistoryPage(next: typeof historyCursors, failure: string) {
    setPageError(null)
    try {
      await queryClient.fetchQuery(historyQuery(next))
      setHistoryCursors(next)
    } catch (error) {
      setPageError(error instanceof Error && error.message ? error.message : failure)
    }
  }
  async function changeInvoicePage(cursor: string | null) {
    if (!cursor) return
    await changeHistoryPage({ invoiceCursor: cursor, paymentCursor: historyCursors.paymentCursor }, "Failed to load invoice page.")
  }

  async function changePaymentPage(cursor: string | null) {
    if (!cursor) return
    await changeHistoryPage({ invoiceCursor: historyCursors.invoiceCursor, paymentCursor: cursor }, "Failed to load payment page.")
  }
  const plan = subscription ? plans.find((candidate) => candidate.id === subscription.planId) : undefined

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <h2 className="text-section-title text-foreground">Plan and billing</h2>
        <p className="mt-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          Billing is not enabled in this release. Any subscription details shown below are read-only.
        </p>
        {billingLoading && <p className="mt-4 text-sm text-muted-foreground">Loading billing information…</p>}
        {billingError && (
          <p className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {billingError}
            {!billingLoading && (
              <Button
                type="button"
                variant="outline"
                className="ml-3"
                onClick={() => {
                  setPageError(null)
                  for (const q of [subscriptionQuery, plansQuery, historyResult]) if (q.error) void q.refetch()
                }}
              >
                Retry
              </Button>
            )}
          </p>
        )}
        {billingLoaded && (
          <>
            {subscription ? (
              <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-xs text-muted-foreground">Subscription status</dt>
                  <dd className="mt-1 font-medium text-foreground">{statusLabel(subscription.status)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Plan</dt>
                  <dd className="mt-1 font-medium text-foreground">{plan?.name ?? plan?.code ?? subscription.planId}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Current period starts</dt>
                  <dd className="mt-1 font-medium text-foreground">{formatDate(subscription.currentPeriodStart)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Current period ends</dt>
                  <dd className="mt-1 font-medium text-foreground">{formatDate(subscription.currentPeriodEnd)}</dd>
                </div>
              </dl>
            ) : (
              <p className="mt-4 rounded-md border border-border bg-muted/50 px-3 py-3 text-sm text-muted-foreground">
                No subscription. Billing is not enabled.
              </p>
            )}
            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <section>
                <h3 className="font-medium text-foreground">Entitlements</h3>
                {subscription?.features && Object.keys(subscription.features).length > 0 ? (
                  <dl className="mt-2 space-y-2 text-sm">
                    {Object.entries(subscription.features).map(([name, value]) => (
                      <div key={name} className="flex justify-between gap-4 border-b border-border py-2">
                        <dt className="text-muted-foreground">{name.replace(/([A-Z])/g, " $1")}</dt>
                        <dd className="text-right font-medium text-foreground">{String(value)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">No entitlements are exposed by the billing API.</p>
                )}
              </section>
              <section>
                <h3 className="font-medium text-foreground">Usage</h3>
                <p className="mt-2 text-sm text-muted-foreground">Usage data is not available from the existing billing APIs.</p>
              </section>
            </div>
          </>
        )}
      </section>

      {billingLoaded && (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <h3 className="text-section-title text-foreground">Invoices</h3>
            {invoices.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No billing invoices.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {invoices.map((invoice) => (
                  <div
                    key={invoice.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm last:border-0"
                  >
                    <div>
                      <p className="font-medium text-foreground">{invoice.invoiceNumber}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(invoice.createdAt)} · {statusLabel(invoice.status)}
                      </p>
                    </div>
                    <p className="font-medium text-foreground">{formatCurrency(invoice.totalMinor, invoice.currency)}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 flex justify-end gap-2">
              {invoicePagination?.prevCursor && (
                <Button variant="outline" onClick={() => void changeInvoicePage(invoicePagination.prevCursor)}>
                  Previous invoice page
                </Button>
              )}
              {invoicePagination?.nextCursor && (
                <Button variant="outline" onClick={() => void changeInvoicePage(invoicePagination.nextCursor)}>
                  Next invoice page
                </Button>
              )}
            </div>
          </section>
          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <h3 className="text-section-title text-foreground">Payments</h3>
            {payments.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No billing payments.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {payments.map((payment) => (
                  <div
                    key={payment.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm last:border-0"
                  >
                    <div>
                      <p className="font-medium text-foreground">{formatDateTime(payment.createdAt)}</p>
                      <p className="text-xs text-muted-foreground">
                        {statusLabel(payment.status)}
                        {payment.paymentMethod ? ` · ${payment.paymentMethod}` : ""}
                        {payment.failureReason ? ` · ${payment.failureReason}` : ""}
                      </p>
                    </div>
                    <p className="font-medium text-foreground">{formatCurrency(payment.amountMinor, payment.currency)}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 flex justify-end gap-2">
              {paymentPagination?.prevCursor && (
                <Button variant="outline" onClick={() => void changePaymentPage(paymentPagination.prevCursor)}>
                  Previous payment page
                </Button>
              )}
              {paymentPagination?.nextCursor && (
                <Button variant="outline" onClick={() => void changePaymentPage(paymentPagination.nextCursor)}>
                  Next payment page
                </Button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}

export function OrganisationPayments() {
  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-section-title text-foreground">Online payments with Razorpay</h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Collect subscription and invoice payments online. This feature is not available yet.
          </p>
        </div>
        <span className={BADGE}>Coming soon</span>
      </div>
      <div>
        <h3 className="text-sm font-medium text-foreground">Planned capabilities</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Card and UPI payments</li>
          <li>Automatic invoices</li>
          <li>Payment history</li>
        </ul>
      </div>
    </section>
  )
}
