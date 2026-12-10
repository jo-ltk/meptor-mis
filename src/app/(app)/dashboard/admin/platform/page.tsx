"use client"

import { useCallback, useEffect, useState } from "react"
import { Building2, CreditCard, Loader2, ShieldAlert, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import Link from "next/link"

type PlatformOrg = {
  id: string
  name: string
  slug: string
  status: string
  plan: string
  memberCount: number
  createdAt: string
}

export default function PlatformAdminPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [orgs, setOrgs] = useState<PlatformOrg[]>([])
  const [updatingId, setUpdatingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch("/api/platform/organisations")
      if (res.status === 401 || res.status === 403) {
        setDenied(true)
        setLoading(false)
        return
      }
      const data = (await res.json()) as { organisations?: PlatformOrg[]; error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to load organisations.")
      } else {
        setOrgs(data.organisations ?? [])
      }
    } catch {
      setError("Network error while loading platform organisations.")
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

  async function toggleStatus(org: PlatformOrg) {
    const nextStatus = org.status === "active" ? "suspended" : "active"
    if (!window.confirm(`${nextStatus === "suspended" ? "Suspend" : "Activate"} ${org.name}?`)) return
    setUpdatingId(org.id)
    setError(null)
    try {
      const res = await fetch(`/api/platform/organisations/${org.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to update status.")
      } else {
        await load()
      }
    } catch {
      setError("Network error while updating status.")
    } finally {
      setUpdatingId(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading platform administration...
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
              Organisation owners and regular users cannot access platform-level controls.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Platform Administration</h1>
          <p className="text-sm text-muted-foreground">
            Manage tenant organisations, statuses, billing, and platform-level governance.
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="flex gap-4">
        <Link href="/dashboard/admin/platform/billing">
          <Button variant="outline">
            <CreditCard className="mr-2 h-4 w-4" />
            Billing
          </Button>
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Organisations ({orgs.length})</CardTitle>
          <CardDescription>Suspending an organisation immediately blocks active sessions.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="divide-y">
            {orgs.map((org) => (
              <div key={org.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  <div>
                    <p className="font-medium">{org.name}</p>
                    <p className="text-xs text-muted-foreground">
                      <code>{org.slug}</code> · {org.memberCount} members · Plan:{" "}
                      <span className="capitalize">{org.plan}</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={org.status === "active" ? "secondary" : "destructive"} className="capitalize">
                    {org.status}
                  </Badge>
                  <Button
                    variant={org.status === "active" ? "outline" : "default"}
                    size="sm"
                    onClick={() => toggleStatus(org)}
                    disabled={updatingId === org.id}
                  >
                    {org.status === "active" ? "Suspend" : "Activate"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
