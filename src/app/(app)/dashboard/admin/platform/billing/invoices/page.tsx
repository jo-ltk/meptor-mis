"use client"

import { useEffect, useState } from "react"
import { apiRequest } from "@/lib/api-client"
import { Loader2, ShieldAlert, ShieldCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import Link from "next/link"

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
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)

  // Debounced and abortable: typing in the search box sends one request after a pause, and an older response can never
  // overwrite a newer one (each change aborts the previous request).
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      setError(null)
      const r = await apiRequest<{ invoices?: Invoice[]; nextCursor?: string | null }>("/platform/billing/invoices", { query: { search, status: statusFilter }, signal: ctrl.signal })
      if (!r.ok && r.aborted) return
      if (!r.ok && (r.status === 401 || r.status === 403)) setDenied(true)
      else if (!r.ok) setError(r.error)
      else {
        setInvoices(r.data.invoices ?? [])
        setNextCursor(r.data.nextCursor ?? null)
      }
      setLoading(false)
    }, search ? 300 : 0)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [search, statusFilter])

  /** Next page (newest first, 50 per page) with the same filters; appended below the current rows. */
  async function loadMore() {
    if (!nextCursor) return
    setLoadingMore(true)
    const r = await apiRequest<{ invoices?: Invoice[]; nextCursor?: string | null }>("/platform/billing/invoices", { query: { search, status: statusFilter, cursor: nextCursor } })
    setLoadingMore(false)
    if (!r.ok) {
      setError(r.error)
      return
    }
    setInvoices((cur) => [...cur, ...(r.data.invoices ?? [])])
    setNextCursor(r.data.nextCursor ?? null)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading invoices...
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
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Billing Invoices</h1>
          <p className="text-sm text-muted-foreground">
            View all SaaS subscription invoices and payments
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Invoices ({invoices.length})</CardTitle>
          <CardDescription>
            Filter by organisation name, invoice number, or status
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4 mb-4">
            <Input
              placeholder="Search organisations or invoices..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-xs"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="max-w-xs px-3 py-2 border rounded-md"
            >
              <option value="">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="open">Open</option>
              <option value="paid">Paid</option>
              <option value="void">Void</option>
              <option value="uncollectible">Uncollectible</option>
            </select>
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
                    ₹{(invoice.totalMinor / 100).toLocaleString()} {invoice.currency}
                  </p>
                  {invoice.dueDate && (
                    <p className="text-xs text-muted-foreground">
                      Due: {new Date(invoice.dueDate).toLocaleDateString()}
                    </p>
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
