"use client"

import { useCallback, useEffect, useState } from "react"
import { CreditCard, Loader2, CheckCircle, Clock, Info } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

type Subscription = {
  id: string
  organisationId: string
  planId: string
  status: string
  trialEndsAt: string | null
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  cancelledAt: string | null
  features: Record<string, boolean | number>
  createdAt: string
  updatedAt: string
}

type Invoice = {
  id: string
  organisationId: string
  subscriptionId: string
  invoiceNumber: string
  status: string
  subtotalMinor: number
  taxMinor: number
  totalMinor: number
  currency: string
  dueDate: string | null
  periodStart: string | null
  periodEnd: string | null
  createdAt: string
}

type Payment = {
  id: string
  organisationId: string
  invoiceId: string
  amountMinor: number
  currency: string
  status: string
  paymentMethod: string | null
  failureReason: string | null
  createdAt: string
}

/** Integer minor units → localized currency. Never floating-point money. */
function formatMoney(amountMinor: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: currency || "INR" }).format(amountMinor / 100)
  } catch {
    return `${(amountMinor / 100).toLocaleString()} ${currency ?? ""}`.trim()
  }
}

/**
 * Organisation billing (read-only in this build).
 *
 * Payment-provider checkout and cancellation are intentionally not exposed here: no payment provider is
 * configured for this product build, and the core MIS works without billing. We never show a fake payment
 * success or a dead checkout/cancel action. Provider-independent subscription data is still shown read-only.
 */
export default function BillingPage() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [subscription, setSubscription] = useState<Subscription | null>(null)
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [payments, setPayments] = useState<Payment[]>([])

  const load = useCallback(async () => {
    setError(null)
    try {
      const [subRes, historyRes] = await Promise.all([
        fetch("/api/organisations/current/billing/subscription"),
        fetch("/api/organisations/current/billing/history"),
      ])

      if (!subRes.ok) throw new Error("Failed to load subscription")
      const subData = (await subRes.json()) as { subscription?: Subscription }
      setSubscription(subData.subscription ?? null)

      if (!historyRes.ok) throw new Error("Failed to load billing history")
      const historyData = (await historyRes.json()) as { invoices?: Invoice[]; payments?: Payment[] }
      setInvoices(historyData.invoices ?? [])
      setPayments(historyData.payments ?? [])
    } catch (err) {
      console.error("Failed to load billing data:", err instanceof Error ? err.name : "UnknownError")
      setError(err instanceof Error ? err.message : "Failed to load billing data")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      if (active) await load()
    })()
    return () => {
      active = false
    }
  }, [load])

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-sm text-muted-foreground" role="status">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
        Loading billing information...
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <CreditCard className="h-6 w-6 text-primary" aria-hidden="true" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
          <p className="text-sm text-muted-foreground">View your subscription, invoices, and payment history</p>
        </div>
      </div>

      {/* Honest provider-not-configured notice; no fake checkout, no dead actions. */}
      <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" role="note">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Payment-provider billing is not configured in this build. The core Meptor MIS is fully usable without it.
          Subscription checkout, plan changes, and cancellation through a payment provider are disabled; any data shown
          below is read-only.
        </span>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <Tabs defaultValue="subscription">
        <TabsList>
          <TabsTrigger value="subscription">Subscription</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="subscription">
          {subscription ? (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <CardTitle>Current Subscription</CardTitle>
                    <CardDescription>
                      Status:{" "}
                      <Badge variant={subscription.status === "active" ? "secondary" : "outline"} className="capitalize">
                        {subscription.status}
                      </Badge>
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Plan ID</p>
                    <p className="font-medium">{subscription.planId}</p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Status</p>
                    <p className="font-medium capitalize">{subscription.status}</p>
                  </div>
                  {subscription.trialEndsAt && (
                    <div>
                      <p className="text-sm text-muted-foreground">Trial Ends</p>
                      <p className="font-medium">{new Date(subscription.trialEndsAt).toLocaleDateString()}</p>
                    </div>
                  )}
                  {subscription.currentPeriodEnd && (
                    <div>
                      <p className="text-sm text-muted-foreground">Period End</p>
                      <p className="font-medium">{new Date(subscription.currentPeriodEnd).toLocaleDateString()}</p>
                    </div>
                  )}
                  {subscription.cancelledAt && (
                    <div>
                      <p className="text-sm text-muted-foreground">Cancelled On</p>
                      <p className="font-medium">{new Date(subscription.cancelledAt).toLocaleDateString()}</p>
                    </div>
                  )}
                </div>

                {Object.keys(subscription.features).length > 0 && (
                  <div>
                    <p className="text-sm font-medium mb-2">Included Features</p>
                    <div className="space-y-1">
                      {Object.entries(subscription.features).map(([key, value]) => (
                        <div key={key} className="flex items-center gap-2 text-sm">
                          <CheckCircle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                          <span className="capitalize">{key.replace(/([A-Z])/g, " $1").toLowerCase()}</span>
                          {typeof value === "number" && `: ${value}`}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  No Active Subscription
                </CardTitle>
                <CardDescription>
                  You are currently on the free plan. Payment-provider upgrade is not available in this build; the core
                  MIS remains fully usable.
                </CardDescription>
              </CardHeader>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="history">
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Invoices</CardTitle>
                <CardDescription>Your billing invoices</CardDescription>
              </CardHeader>
              <CardContent>
                {invoices.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No invoices yet</p>
                ) : (
                  <div className="divide-y">
                    {invoices.map((invoice) => (
                      <div key={invoice.id} className="flex items-center justify-between py-3">
                        <div>
                          <p className="font-medium">{invoice.invoiceNumber}</p>
                          <p className="text-sm text-muted-foreground">{formatMoney(invoice.totalMinor, invoice.currency)}</p>
                        </div>
                        <Badge variant={invoice.status === "paid" ? "secondary" : "outline"} className="capitalize">
                          {invoice.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Payments</CardTitle>
                <CardDescription>Your payment history</CardDescription>
              </CardHeader>
              <CardContent>
                {payments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No payments yet</p>
                ) : (
                  <div className="divide-y">
                    {payments.map((payment) => (
                      <div key={payment.id} className="flex items-center justify-between py-3">
                        <div>
                          <p className="font-medium">{formatMoney(payment.amountMinor, payment.currency)}</p>
                          <p className="text-sm text-muted-foreground">{new Date(payment.createdAt).toLocaleString()}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={payment.status === "succeeded" ? "secondary" : "destructive"} className="capitalize">
                            {payment.status}
                          </Badge>
                          {payment.failureReason && <p className="text-xs text-destructive">{payment.failureReason}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
