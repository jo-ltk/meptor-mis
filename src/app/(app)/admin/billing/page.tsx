"use client"

import { useCallback, useEffect, useState } from "react"
import { CreditCard, FileText, Loader2, AlertCircle, CheckCircle, Clock, TrendingUp, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

type SubscriptionStatus = {
  hasSubscription: boolean
  status: string | null
  trialEndsAt: string | null
  currentPeriodEnd: string | null
}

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

type Plan = {
  id: string
  code: string
  name: string
  description: string | null
  interval: string
  currency: string
  priceMinor: number
  trialDays: number | null
  features: Record<string, boolean | number>
  status: string
  version: number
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

export default function BillingPage() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [subscription, setSubscription] = useState<Subscription | null>(null)
  const [status, setStatus] = useState<SubscriptionStatus | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [upgradeDialogOpen, setUpgradeDialogOpen] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const [subRes, plansRes, historyRes] = await Promise.all([
        fetch("/api/organisations/current/billing/subscription"),
        fetch("/api/organisations/current/billing/plans"),
        fetch("/api/organisations/current/billing/history"),
      ])

      if (!subRes.ok) {
        throw new Error("Failed to load subscription")
      }
      const subData = (await subRes.json()) as { subscription?: Subscription; status?: SubscriptionStatus }
      setSubscription(subData.subscription ?? null)
      setStatus(subData.status ?? null)

      if (!plansRes.ok) {
        throw new Error("Failed to load plans")
      }
      const plansData = (await plansRes.json()) as { plans?: Plan[] }
      setPlans(plansData.plans ?? [])

      if (!historyRes.ok) {
        throw new Error("Failed to load billing history")
      }
      const historyData = (await historyRes.json()) as { invoices?: Invoice[]; payments?: Payment[] }
      setInvoices(historyData.invoices ?? [])
      setPayments(historyData.payments ?? [])
    } catch (err) {
      console.error("Failed to load billing data:", err)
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

  async function handleCancel(cancelAtPeriodEnd: boolean) {
    try {
      const res = await fetch("/api/organisations/current/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", cancelAtPeriodEnd }),
      })

      if (!res.ok) {
        throw new Error("Failed to cancel subscription")
      }

      setCancelDialogOpen(false)
      await load()
    } catch (err) {
      console.error("Failed to cancel subscription:", err)
      setError(err instanceof Error ? err.message : "Failed to cancel subscription")
    }
  }

  async function handleUpgrade() {
    if (!selectedPlan) return

    try {
      const res = await fetch("/api/organisations/current/billing/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planCode: selectedPlan.code,
          trialDays: selectedPlan.trialDays || undefined,
        }),
      })

      if (!res.ok) {
        throw new Error("Failed to upgrade subscription")
      }

      setUpgradeDialogOpen(false)
      setSelectedPlan(null)
      await load()
    } catch (err) {
      console.error("Failed to upgrade subscription:", err)
      setError(err instanceof Error ? err.message : "Failed to upgrade subscription")
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading billing information...
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <CreditCard className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
          <p className="text-sm text-muted-foreground">
            Manage your subscription, view invoices, and payment history
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <Tabs defaultValue="subscription">
        <TabsList>
          <TabsTrigger value="subscription">Subscription</TabsTrigger>
          <TabsTrigger value="plans">Plans</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="subscription">
          {subscription ? (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Current Subscription</CardTitle>
                    <CardDescription>
                      Status: <Badge variant={subscription.status === "active" ? "secondary" : "outline"} className="capitalize">
                        {subscription.status}
                      </Badge>
                    </CardDescription>
                  </div>
                  {subscription.status === "active" && (
                    <Button variant="outline" onClick={() => setCancelDialogOpen(true)}>
                      Cancel Subscription
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Plan</p>
                    <p className="font-medium">Plan ID: {subscription.planId}</p>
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
                      <p className="text-sm text-muted-foreground">Next Billing Date</p>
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
                          <CheckCircle className="h-4 w-4 text-green-600" />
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
                <CardTitle>No Active Subscription</CardTitle>
                <CardDescription>
                  You are currently on the free plan. Upgrade to access additional features.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button onClick={() => setUpgradeDialogOpen(true)}>View Available Plans</Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="plans">
          <Card>
            <CardHeader>
              <CardTitle>Available Plans</CardTitle>
              <CardDescription>Choose a plan that fits your needs</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                {plans.map((plan) => (
                  <Card key={plan.id}>
                    <CardHeader>
                      <CardTitle>{plan.name}</CardTitle>
                      <CardDescription>{plan.description}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="flex items-baseline gap-2">
                        <span className="text-3xl font-bold">₹{(plan.priceMinor / 100).toLocaleString()}</span>
                        <span className="text-muted-foreground">/{plan.interval}</span>
                      </div>
                      {plan.trialDays && (
                        <p className="text-sm text-green-600">
                          <Clock className="inline h-4 w-4 mr-1" />
                          {plan.trialDays} day trial
                        </p>
                      )}
                      <Button
                        className="w-full"
                        onClick={() => {
                          setSelectedPlan(plan)
                          setUpgradeDialogOpen(true)
                        }}
                      >
                        {subscription ? "Change Plan" : "Subscribe"}
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>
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
                          <p className="text-sm text-muted-foreground">
                            ₹{(invoice.totalMinor / 100).toLocaleString()} {invoice.currency}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={invoice.status === "paid" ? "secondary" : "outline"} className="capitalize">
                            {invoice.status}
                          </Badge>
                          <Button variant="outline" size="sm">
                            <FileText className="mr-2 h-4 w-4" />
                            Download
                          </Button>
                        </div>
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
                          <p className="font-medium">
                            ₹{(payment.amountMinor / 100).toLocaleString()} {payment.currency}
                          </p>
                          <p className="text-sm text-muted-foreground">{new Date(payment.createdAt).toLocaleString()}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={payment.status === "succeeded" ? "secondary" : "destructive"} className="capitalize">
                            {payment.status}
                          </Badge>
                          {payment.failureReason && (
                            <p className="text-xs text-destructive">{payment.failureReason}</p>
                          )}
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

      {/* Cancel Dialog */}
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Subscription</DialogTitle>
            <DialogDescription>
              Are you sure you want to cancel your subscription? Your access will continue until the end of the current billing period.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelDialogOpen(false)}>
              Keep Subscription
            </Button>
            <Button variant="destructive" onClick={() => handleCancel(true)}>
              Cancel Subscription
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upgrade Dialog */}
      <Dialog open={upgradeDialogOpen} onOpenChange={setUpgradeDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {subscription ? "Change Plan" : "Subscribe to Plan"}
            </DialogTitle>
            <DialogDescription>
              {selectedPlan && (
                <>
                  You are about to {subscription ? "change to" : "subscribe to"} the <strong>{selectedPlan.name}</strong> plan at{" "}
                  ₹{(selectedPlan.priceMinor / 100).toLocaleString()}/{selectedPlan.interval}.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUpgradeDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleUpgrade}>
              {subscription ? "Change Plan" : "Subscribe"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
