"use client"

import { useEffect, useState } from "react"
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query"
import { apiPagedQuery, isDenied } from "@/lib/query/api"
import { Loader2, ShieldAlert, ShieldCheck } from "lucide-react"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { HoverLink as Link } from "@/components/hover-link"
import { formatDate } from "@/lib/dates"

type Invoice = {
  id: string
  organisationId: string
  organisationName: string
  organisationSlug: string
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

export default function PlatformBillingInvoicesPage() {
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  // Typing sends one request after a 300 ms pause; a filter change is immediate. Each filter set is its own cached query,
  // so an older answer can never overwrite a newer one, and going back to an earlier filter repaints at once.
  const [debounced, setDebounced] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), search ? 300 : 0)
    return () => clearTimeout(timer)
  }, [search])

  const q = useInfiniteQuery({
    ...apiPagedQuery<{ invoices?: Invoice[]; nextCursor?: string | null }>("/platform/billing/invoices", {
      search: debounced,
      status: statusFilter,
    }),
    placeholderData: keepPreviousData,
  })
  const loading = q.isPending
  const denied = isDenied(q.error)
  const error = q.error && !denied ? q.error.message : null
  const invoices = q.data?.pages.flatMap((p) => p.invoices ?? []) ?? []
  const nextCursor = q.hasNextPage ? "more" : null
  const loadingMore = q.isFetchingNextPage

  /** Next page (newest first, 50 per page) with the same filters; appended below the current rows. */
  function loadMore() {
    if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage()
  }

  if (loading) {
    return (
      <div {...PAGE_LOADING} className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading invoices…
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
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Billing Invoices</h1>
          <p className="text-sm text-muted-foreground">View all SaaS subscription invoices and payments</p>
        </div>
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
          <CardTitle>Invoices ({invoices.length})</CardTitle>
          <CardDescription>Filter by organisation name, invoice number, or status</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4 mb-4">
            <Input
              placeholder="Search organisations or invoices…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-xs"
            />
            <AppDropdown
              aria-label="Status"
              value={statusFilter}
              onChange={setStatusFilter}
              className="max-w-xs"
              options={[
                { value: "", label: "All Statuses" },
                { value: "draft", label: "Draft" },
                { value: "open", label: "Open" },
                { value: "paid", label: "Paid" },
                { value: "void", label: "Void" },
                { value: "uncollectible", label: "Uncollectible" },
              ]}
            />
          </div>
          <div className="divide-y">
            {invoices.map((invoice) => (
              <div key={invoice.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium">{invoice.invoiceNumber}</p>
                    <Badge variant={invoice.status === "paid" ? "secondary" : "outline"} className="capitalize">
                      {invoice.status}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    {invoice.organisationName} ({invoice.organisationSlug})
                  </p>
                  <p className="text-sm">
                    ₹{(invoice.totalMinor / 100).toLocaleString("en-IN")} {invoice.currency}
                  </p>
                  {invoice.dueDate && (
                    <p className="text-xs text-muted-foreground">Due: {formatDate(invoice.dueDate)}</p>
                  )}
                </div>
                {/* No dead download action: no SaaS-invoice PDF route is implemented. */}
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

      <div className="flex items-center gap-4">
        <Link href="/dashboard/admin/platform/billing">
          <Button variant="outline">Back to Billing Overview</Button>
        </Link>
      </div>
    </div>
  )
}
