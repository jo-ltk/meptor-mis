"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, Plus, ShieldAlert, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import Link from "next/link"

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
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch("/api/platform/billing/plans")
      if (res.status === 401 || res.status === 403) {
        setDenied(true)
        setLoading(false)
        return
      }
      const data = (await res.json()) as { plans?: Plan[]; error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to load plans.")
      } else {
        setPlans(data.plans ?? [])
      }
    } catch {
      setError("Network error while loading plans.")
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
        Loading plans...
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
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-primary" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Subscription Plans</h1>
            <p className="text-sm text-muted-foreground">
              Manage subscription plans, pricing, and feature entitlements
            </p>
          </div>
        </div>
        <Button>
          <Plus className="mr-2 h-4 w-4" />
          Create Plan
        </Button>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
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
                    <code>{plan.code}</code> · ₹{(plan.priceMinor / 100).toLocaleString()} {plan.currency} ·{" "}
                    {plan.trialDays ? `${plan.trialDays} day trial` : "No trial"}
                  </p>
                  {plan.description && <p className="text-sm text-muted-foreground">{plan.description}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm">
                    Edit
                  </Button>
                  {plan.status === "active" && (
                    <Button variant="outline" size="sm">
                      Archive
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center gap-4">
        <Link href="/admin/platform/billing">
          <Button variant="outline">Back to Billing Overview</Button>
        </Link>
      </div>
    </div>
  )
}
