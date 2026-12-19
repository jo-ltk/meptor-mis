"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Mail, RefreshCw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DEMO_REQUEST_KIND_LABEL, demoRequestKind } from "@/lib/demo-request-kind"

type RequestRow = {
  id: string
  name: string
  email: string
  phone: string | null
  company: string
  teamSize: string | null
  message: string | null
  intent: string
  modules: Record<string, boolean>
  status: string
  emailDeliveryStatus: string
  emailLastError: string | null
  emailAttempts: number
  createdAt: string
}

export function DemoRequestsAdmin({ rows }: { rows: RequestRow[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  async function retry(id: string) {
    setBusy(id)
    setError("")
    setNotice("")
    try {
      const response = await fetch(`/api/platform/demo-requests/${id}/retry`, { method: "POST" })
      const result = (await response.json()) as { emailStatus?: string; error?: string }
      if (!response.ok) setError(result.error ?? "Email retry failed.")
      else {
        setNotice(result.emailStatus === "sent" ? "Notification email sent." : "Request retained; email notification is still pending.")
        router.refresh()
      }
    } catch {
      setError("Could not reach the server. Try again.")
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary" role="status">
          {notice}
        </p>
      )}
      {rows.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">No demo or licence requests yet.</CardContent>
        </Card>
      ) : (
        rows.map((row) => (
          <Card key={row.id}>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle className="text-base">
                  {row.name} · {row.company}
                </CardTitle>
                <p className="text-sm text-muted-foreground">
                  {row.email}
                  {row.phone ? ` · ${row.phone}` : ""} · {row.teamSize || "Team size not provided"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {DEMO_REQUEST_KIND_LABEL[demoRequestKind(row.intent, row.message)]} · {new Date(row.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{row.status}</Badge>
                <Badge variant={row.emailDeliveryStatus === "sent" ? "secondary" : "destructive"}>Email {row.emailDeliveryStatus}</Badge>
                {row.emailDeliveryStatus !== "sent" && (
                  <Button size="sm" variant="outline" onClick={() => retry(row.id)} disabled={busy === row.id}>
                    <RefreshCw className={`mr-2 h-4 w-4 ${busy === row.id ? "animate-spin" : ""}`} />
                    Retry email
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p className="flex items-center gap-2 text-muted-foreground">
                <Mail className="h-4 w-4" />
                {row.emailAttempts} email attempt{row.emailAttempts === 1 ? "" : "s"}
                {row.emailLastError === "configuration_missing"
                  ? " · Resend settings are incomplete"
                  : row.emailLastError === "delivery_failed"
                    ? " · Last send failed"
                    : ""}
              </p>
              <p>
                <span className="font-medium">Modules:</span>{" "}
                {[
                  row.modules.recruitment && "Recruitment",
                  row.modules.hrServices && "HR Services",
                  row.modules.businessDevelopment && "Business Development",
                ]
                  .filter(Boolean)
                  .join(", ") || "None selected"}
              </p>
              {row.message && (
                <p className="whitespace-pre-wrap">
                  <span className="font-medium">Message:</span> {row.message}
                </p>
              )}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  )
}
