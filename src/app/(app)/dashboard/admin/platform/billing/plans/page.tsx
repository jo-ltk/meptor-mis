"use client"

import { useQuery } from "@tanstack/react-query"
import { apiQuery, isDenied } from "@/lib/query/api"
import { Loader2, ShieldAlert, ShieldCheck } from "lucide-react"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { HoverLink as Link } from "@/components/hover-link"

type Plan = {
  id: string
  code: string
  name: string
  description: string | null
  interval: string
  currency: string
  priceMinor: number
  trialDays: number | null
  status: string
  version: number
  createdAt: string
  updatedAt: string
}

export default function PlatformBillingPlansPage() {
  const q = useQuery(apiQuery<{ plans?: Plan[] }>("/platform/billing/plans"))
  const loading = q.isPending
  const denied = isDenied(q.error)
  const error = q.error && !denied ? q.error.message : null
  const plans = q.data?.plans ?? []

  if (loading) {
    return (
      <div {...PAGE_LOADING} className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading plans…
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
            <CardDescription>Organisation owners and regular users cannot access platform-level billing controls.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-primary" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Subscription Plans</h1>
            <p className="text-sm text-muted-foreground">Manage subscription plans, pricing, and feature entitlements</p>
          </div>
        </div>
        {/* Plan creation/editing is not exposed in this read-only build; no dead action buttons. */}
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
          <Button size="sm" variant="outline" className="ml-3" onClick={() => void q.refetch()}>
            Retry
          </Button>
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Plans ({plans.length})</CardTitle>
          <CardDescription>
            Active plans are available for new subscriptions. Inactive plans remain available to existing subscribers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="divide-y">
            {plans.map((plan) => (
              <div key={plan.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium">{plan.name}</p>
                    <Badge variant={plan.status === "active" ? "secondary" : "outline"} className="capitalize">
                      {plan.status}
                    </Badge>
                    <Badge variant="outline" className="capitalize">
                      {plan.interval}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    <code>{plan.code}</code> {(plan.priceMinor / 100).toLocaleString("en-IN")} {plan.currency}{" "}
                    {plan.trialDays ? `${plan.trialDays} day trial` : "No trial"}
                  </p>
                  {plan.description && <p className="text-sm text-muted-foreground">{plan.description}</p>}
                </div>
                {/* Read-only: plan editing/archiving not exposed here (P9-DB-004 / plan versioning not verified). */}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center gap-4">
        <Link href="/dashboard/admin/platform/billing">
          <Button variant="outline">Back to Billing Overview</Button>
        </Link>
      </div>
    </div>
  )
}
