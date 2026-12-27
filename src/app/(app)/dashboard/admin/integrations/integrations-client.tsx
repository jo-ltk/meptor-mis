"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { apiRequest } from "@/lib/api-client"
import { ApiError, apiKey, apiQuery, isDenied } from "@/lib/query/api"
import { KeyRound, Loader2, Plug, ShieldAlert, Trash2 } from "lucide-react"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { Badge } from "@/components/ui/badge"
import { BusyLabel } from "@/components/ui/busy-label"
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

export function OrganisationIntegrationsClient() {
  const [actionError, setActionError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [secrets, setSecrets] = useState<Record<string, string>>({})

  type IntegrationList = { integrations?: IntegrationItem[] }
  const PATH = "/organisations/current/integrations"
  const queryClient = useQueryClient()
  const list = useQuery(apiQuery<IntegrationList>(PATH))
  const loading = list.isPending
  const denied = isDenied(list.error)
  const items = list.data?.integrations ?? []

  // Save or remove one provider's credentials; on success the list is re-read from the server (never patched locally).
  const change = useMutation({
    mutationFn: async ({ provider, secret }: { provider: string; secret?: string }) => {
      const r = secret
        ? await apiRequest(PATH, { method: "PUT", body: { provider, secret, status: "configured" } })
        : await apiRequest(`${PATH}/${encodeURIComponent(provider)}`, { method: "DELETE" })
      if (!r.ok) throw new ApiError(r.error, r.status)
    },
    onMutate: () => {
      setActionError(null)
      setSuccess(null)
    },
    onSuccess: (_, { provider, secret }) => {
      if (secret) setSecrets((prev) => ({ ...prev, [provider]: "" }))
      setSuccess(secret ? `Saved ${provider} credentials securely.` : `Removed ${provider} credentials.`)
      return queryClient.invalidateQueries({ queryKey: apiKey(PATH) })
    },
    onError: (e) => setActionError(e.message),
  })
  const saving = change.isPending ? change.variables.provider : null
  const error = actionError ?? (list.error && !denied ? list.error.message : null)

  function handleSave(provider: string) {
    const secret = secrets[provider]?.trim()
    if (!secret) {
      setActionError("Enter a credential or secret before saving.")
      return
    }
    change.mutate({ provider, secret })
  }

  function handleDelete(provider: string) {
    if (!window.confirm(`Remove ${provider} credentials for this organisation?`)) return
    change.mutate({ provider })
  }

  if (loading) {
    return (
      <div {...PAGE_LOADING} className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading integrations…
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
          <h1 className="text-page-title">Organisation Integrations</h1>
          <p className="text-sm text-muted-foreground">Credentials are encrypted at rest and never exposed after saving.</p>
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
          {list.error && (
          <Button size="sm" variant="outline" className="ml-3" onClick={() => void list.refetch()}>
            Retry
          </Button>
          )}
        </p>
      )}
      {success && <p className="rounded-md bg-success-soft px-3 py-2 text-sm text-success">{success}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        {PROVIDERS.map((p) => {
          const existing = items.find((i) => i.provider === p.id)
          return (
            <Card key={p.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">{p.label}</CardTitle>
                  <Badge variant={existing ? "secondary" : "outline"}>{existing ? existing.status : "Not configured"}</Badge>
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
                  <Button size="sm" onClick={() => handleSave(p.id)} disabled={saving === p.id}>
                    <BusyLabel busy={saving === p.id ? "Saving…" : undefined}>{existing ? "Rotate secret" : "Save"}</BusyLabel>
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
