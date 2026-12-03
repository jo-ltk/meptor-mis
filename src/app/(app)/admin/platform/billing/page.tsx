"use client"

import { useCallback, useEffect, useState } from "react"
import { CreditCard, DollarSign, Loader2, ShieldAlert, ShieldCheck, TrendingUp, Users, AlertCircle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import Link from "next/link"

type BillingOverview = {
  totalOrganisations: number
  activeSubscriptions: number
  freePlanOrgs: number
  trialSubscriptions: number
  pastDueSubscriptions: number
  cancelledSubscriptions: number
  mrr: number
  arr: number
  recentEvents: Array<{
    id: string
    eventType: string
    entityId: string
    organisationId: string | null
    createdAt: string
  }>
  recentPayments: Array<{
    id: string
    organisationId: string
    amountMinor: number
    currency: string
    status: string
    createdAt: string
  }>
  failedPayments: Array<{
    id: string
    organisationId: string
    amountMinor: number
    currency: string
    failureReason: string | null
    createdAt: string
  }>
}

export default function PlatformBillingPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [overview, setOverview] = useState<BillingOverview | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch("/api/platform/billing/overview")
      if (res.status === 401 || res.status === 403) {
        setDenied(true)
        setLoading(false)
        return
      }
      const data = (await res.json()) as { overview?: BillingOverview; error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to load billing overview.")
      } else {
        setOverview(data.overview ?? null)
      }
    } catch {
      setError("Network error while loading billing overview.")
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
      <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading billing overview...
      </div>
    )
  }

  if (denied) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2 text-destructive">
              <ShieldAlert className="h-5 w-5" />
              <CardTitle>Platform administrator access required</CardTitle>
            </div>
            <CardDescription>
              Organisation owners and regular users cannot access platform-level billing controls.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Platform Billing</h1>
          <p className="text-sm text-muted-foreground">
            Manage subscription plans, organisation subscriptions, and billing.
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {overview && (
        <>
          {/* Metrics Grid */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Total Organisations</CardTitle>
                <Users className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overview.totalOrganisations}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Active Subscriptions</CardTitle>
                <CreditCard className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overview.activeSubscriptions}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Free Plan Orgs</CardTitle>
                <Users className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overview.freePlanOrgs}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Trial Subscriptions</CardTitle>
                <TrendingUp className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overview.trialSubscriptions}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Past Due</CardTitle>
                <AlertCircle className="h-4 w-4 text-destructive" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-destructive">{overview.pastDueSubscriptions}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Cancelled</CardTitle>
                <AlertCircle className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{overview.cancelledSubscriptions}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">MRR</CardTitle>
                <DollarSign className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">₹{overview.mrr.toLocaleString()}</div>
                <p className="text-xs text-muted-foreground">Monthly Recurring Revenue</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">ARR</CardTitle>
                <DollarSign className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">₹{overview.arr.toLocaleString()}</div>
                <p className="text-xs text-muted-foreground">Annual Recurring Revenue</p>
              </CardContent>
            </Card>
          </div>

          {/* Navigation Cards */}
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Subscription Plans</CardTitle>
                <CardDescription>Manage plan configuration and pricing</CardDescription>
              </CardHeader>
              <CardContent>
                <Link href="/admin/platform/billing/plans">
                  <Button className="w-full">Manage Plans</Button>
                </Link>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Organisation Subscriptions</CardTitle>
                <CardDescription>View and manage all subscriptions</CardDescription>
              </CardHeader>
              <CardContent>
                <Link href="/admin/platform/billing/subscriptions">
                  <Button className="w-full">View Subscriptions</Button>
                </Link>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Billing Invoices</CardTitle>
                <CardDescription>View all invoices and payments</CardDescription>
              </CardHeader>
              <CardContent>
                <Link href="/admin/platform/billing/invoices">
                  <Button className="w-full">View Invoices</Button>
                </Link>
              </CardContent>
            </Card>
          </div>

          {/* Recent Events */}
          <Card>
            <CardHeader>
              <CardTitle>Recent Subscription Events</CardTitle>
              <CardDescription>Latest billing events across all organisations</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="divide-y">
                {overview.recentEvents.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4">No recent events</p>
                ) : (
                  overview.recentEvents.map((event) => (
                    <div key={event.id} className="flex items-center justify-between py-3">
                      <div>
                        <p className="font-medium">{event.eventType}</p>
                        <p className="text-xs text-muted-foreground">{event.entityId}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString()}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>

          {/* Failed Payments */}
          {overview.failedPayments.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-destructive">Failed Payments</CardTitle>
                <CardDescription>Recent payment failures requiring attention</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="divide-y">
                  {overview.failedPayments.map((payment) => (
                    <div key={payment.id} className="flex items-center justify-between py-3">
                      <div>
                        <p className="font-medium">
                          ₹{(payment.amountMinor / 100).toLocaleString()} {payment.currency}
                        </p>
                        <p className="text-xs text-muted-foreground">{payment.failureReason || "Unknown error"}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">{new Date(payment.createdAt).toLocaleString()}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
