"use client"

import { useCallback, useEffect, useState } from "react"
import { apiRequest } from "@/lib/api-client"
import { KeyRound, Loader2, Plug, ShieldAlert, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type IntegrationItem = {
  id: string
  provider: string
  status: string
  hasSecret: boolean
  secretHint: string | null
  config: Record<string, string>
}

const PROVIDERS = [
  { id: "resend", label: "Resend Email", description: "Transactional email delivery for invitations and alerts." },
  { id: "openrouter", label: "OpenRouter AI", description: "AI assistant provider credentials." },
  { id: "storage", label: "Object Storage", description: "Tenant-scoped file storage credentials." },
  { id: "google_ads", label: "Google Ads", description: "Google Ads reporting integration." },
  { id: "meta_ads", label: "Meta Ads", description: "Meta Ads reporting integration." },
  { id: "webhook", label: "Outbound Webhook", description: "Signed webhook endpoint for organisation events." },
] as const

export default function OrganisationIntegrationsPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [items, setItems] = useState<IntegrationItem[]>([])
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState<string | null>(null)

  type IntegrationList = { integrations?: IntegrationItem[] }

  // Shared same-origin client: typed result, consistent errors, and the first load is aborted if the screen closes.
  const load = useCallback(async (signal?: AbortSignal) => {
    setError(null)
    const r = await apiRequest<IntegrationList>("/organisations/current/integrations", { signal })
    if (!r.ok && r.aborted) return
    if (!r.ok && (r.status === 401 || r.status === 403)) setDenied(true)
    else if (!r.ok) setError(r.error)
    else setItems(r.data.integrations ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    ;(async () => {
      await load(ctrl.signal)
    })()
    return () => ctrl.abort()
  }, [load])

  async function handleSave(provider: string) {
    const secret = secrets[provider]?.trim()
    if (!secret) {
      setError("Enter a credential or secret before saving.")
      return
    }
    setSaving(provider)
    setError(null)
    setSuccess(null)
    const r = await apiRequest("/organisations/current/integrations", { method: "PUT", body: { provider, secret, status: "configured" } })
    if (!r.ok) setError(r.error)
    else {
      setSecrets((prev) => ({ ...prev, [provider]: "" }))
      setSuccess(`Saved ${provider} credentials securely.`)
      await load()
    }
    setSaving(null)
  }

  async function handleDelete(provider: string) {
    if (!window.confirm(`Remove ${provider} credentials for this organisation?`)) return
    setSaving(provider)
    setError(null)
    setSuccess(null)
    const r = await apiRequest(`/organisations/current/integrations/${encodeURIComponent(provider)}`, { method: "DELETE" })
    if (!r.ok) setError(r.error)
    else {
      setSuccess(`Removed ${provider} credentials.`)
      await load()
    }
    setSaving(null)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading integrations...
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
              <CardTitle>Access denied</CardTitle>
            </div>
            <CardDescription>Only organisation owners and administrators can manage integrations.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-2">
        <Plug className="h-6 w-6 text-primary" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Organisation Integrations</h1>
          <p className="text-sm text-muted-foreground">
            Credentials are encrypted at rest and never exposed after saving.
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
          {success}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {PROVIDERS.map((p) => {
          const existing = items.find((i) => i.provider === p.id)
          return (
            <Card key={p.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">{p.label}</CardTitle>
                  <Badge variant={existing ? "secondary" : "outline"}>
                    {existing ? existing.status : "Not configured"}
                  </Badge>
                </div>
                <CardDescription>{p.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {existing?.secretHint && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <KeyRound className="h-3.5 w-3.5" />
                    Saved secret: <code>{existing.secretHint}</code>
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor={`secret-${p.id}`}>API key / Secret</Label>
                  <Input
                    id={`secret-${p.id}`}
                    type="password"
                    placeholder={existing ? "Enter new secret to rotate" : "Enter secret"}
                    value={secrets[p.id] ?? ""}
                    onChange={(e) => setSecrets((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    disabled={saving === p.id}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => handleSave(p.id)}
                    disabled={saving === p.id}
                  >
                    {saving === p.id ? "Saving..." : existing ? "Rotate secret" : "Save"}
                  </Button>
                  {existing && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleDelete(p.id)}
                      disabled={saving === p.id}
                      aria-label={`Remove ${p.label}`}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
