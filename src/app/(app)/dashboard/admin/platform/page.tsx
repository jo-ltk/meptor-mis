"use client"

import { useState } from "react"
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query"
import { apiRequest } from "@/lib/api-client"
import { apiPagedQuery, isDenied } from "@/lib/query/api"
import { Building2, CreditCard, Loader2, Mail, ShieldAlert, ShieldCheck } from "lucide-react"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { HoverLink as Link } from "@/components/hover-link"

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
  const [actionError, setActionError] = useState<string | null>(null)
  const [updatingId, setUpdatingId] = useState<string | null>(null)

  type OrgPage = { organisations?: PlatformOrg[]; nextCursor?: string | null }
  const queryClient = useQueryClient()
  const pagesQuery = apiPagedQuery<OrgPage>("/platform/organisations")
  // Newest first, 50 per page; "Load more" fetches the next keyset page. Cancelled if the screen closes first.
  const q = useInfiniteQuery(pagesQuery)
  const loading = q.isPending
  const denied = isDenied(q.error)
  const error = actionError ?? (q.error && !denied ? q.error.message : null)
  const orgs = q.data?.pages.flatMap((p) => p.organisations ?? []) ?? []
  const nextCursor = q.hasNextPage ? "more" : null
  const loadingMore = q.isFetchingNextPage

  function loadMore() {
    if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage()
  }

  async function toggleStatus(org: PlatformOrg) {
    const nextStatus = org.status === "active" ? "suspended" : "active"
    if (!window.confirm(`${nextStatus === "suspended" ? "Suspend" : "Activate"} ${org.name}?`)) return
    setUpdatingId(org.id)
    setActionError(null)
    const r = await apiRequest<{ organisation?: { status?: string } }>(`/platform/organisations/${encodeURIComponent(org.id)}/status`, {
      method: "PATCH",
      body: { status: nextStatus },
    })
    setUpdatingId(null)
    if (!r.ok) {
      setActionError(r.error)
      return
    }
    // Update the one row from the server's answer instead of reloading every page of organisations.
    const status = r.data.organisation?.status ?? nextStatus
    queryClient.setQueryData<InfiniteData<OrgPage, string | null>>(
      pagesQuery.queryKey,
      (cur) =>
        cur && {
          ...cur,
          pages: cur.pages.map((p) => ({ ...p, organisations: p.organisations?.map((o) => (o.id === org.id ? { ...o, status } : o)) })),
        },
    )
  }

  if (loading) {
    return (
      <div {...PAGE_LOADING} className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading platform administration…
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
            <CardDescription>Organisation owners and regular users cannot access platform-level controls.</CardDescription>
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
          <p className="text-sm text-muted-foreground">Manage tenant organisations, statuses, billing, and platform-level governance.</p>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
          {q.error && (
          <Button size="sm" variant="outline" className="ml-3" onClick={() => void q.refetch()}>
            Retry
          </Button>
          )}
        </p>
      )}

      <div className="flex gap-4">
        <Link href="/dashboard/admin/platform/billing">
          <Button variant="outline">
            <CreditCard className="mr-2 h-4 w-4" />
            Billing
          </Button>
        </Link>
        <Link href="/dashboard/admin/platform/licences">
          <Button variant="outline">
            <ShieldCheck className="mr-2 h-4 w-4" />
            Licences
          </Button>
        </Link>
        <Link href="/dashboard/admin/platform/demo-requests">
          <Button variant="outline">
            <Mail className="mr-2 h-4 w-4" />
            Demo requests
          </Button>
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            Organisations ({orgs.length}
            {nextCursor ? "+" : ""})
          </CardTitle>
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
                      <code>{org.slug}</code> · {org.memberCount} members · Plan: <span className="capitalize">{org.plan}</span>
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
          {nextCursor && (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
