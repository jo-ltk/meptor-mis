"use client"

import { useCallback, useEffect, useState } from "react"
import { Building2, Loader2, MailPlus, ShieldAlert, Trash2, UserCheck } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

type OrgDetails = {
  id: string
  name: string
  slug: string
  status: string
  plan: string
}

type OrgSettings = {
  currency: string
  fiscalYearStart: number
  dataMode: string
  aiEnabled: boolean
}

type Member = {
  id: string
  userId: string
  name: string
  email: string
  role: string
  isDefault: boolean
}

type Invitation = {
  id: string
  email: string
  role: string
  status: string
  expiresAt: string
}

const ASSIGNABLE_ROLES = ["owner", "admin", "manager", "employee", "viewer"] as const

export default function OrganisationManagementPage() {
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  const [org, setOrg] = useState<OrgDetails | null>(null)
  const [settings, setSettings] = useState<OrgSettings | null>(null)
  const [currentRole, setCurrentRole] = useState<string>("viewer")
  const [members, setMembers] = useState<Member[]>([])
  const [invitations, setInvitations] = useState<Invitation[]>([])

  const [orgName, setOrgName] = useState("")
  const [currency, setCurrency] = useState("INR")
  const [savingSettings, setSavingSettings] = useState(false)

  const [inviteEmail, setInviteEmail] = useState("")
  const [inviteRole, setInviteRole] = useState("viewer")
  const [inviting, setInviting] = useState(false)
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null)

  const canManage = currentRole === "owner" || currentRole === "admin"

  const loadAll = useCallback(async () => {
    setError(null)
    try {
      const orgRes = await fetch("/api/organisations/current")
      if (orgRes.status === 403 || orgRes.status === 401) {
        setDenied(true)
        setLoading(false)
        return
      }
      const orgData = (await orgRes.json()) as {
        organisation?: OrgDetails
        settings?: OrgSettings
        role?: string
        error?: string
      }
      if (!orgRes.ok || !orgData.organisation) {
        setError(orgData.error ?? "Failed to load organisation.")
        setLoading(false)
        return
      }

      setOrg(orgData.organisation)
      setOrgName(orgData.organisation.name)
      setSettings(orgData.settings ?? null)
      setCurrency(orgData.settings?.currency ?? "INR")
      setCurrentRole(orgData.role ?? "viewer")

      if (orgData.role === "owner" || orgData.role === "admin" || orgData.role === "manager") {
        const memRes = await fetch("/api/organisations/current/members")
        if (memRes.ok) {
          const memData = (await memRes.json()) as { members?: Member[] }
          setMembers(memData.members ?? [])
        }
      }

      if (orgData.role === "owner" || orgData.role === "admin") {
        const invRes = await fetch("/api/organisations/current/invitations")
        if (invRes.ok) {
          const invData = (await invRes.json()) as { invitations?: Invitation[] }
          setInvitations(invData.invitations ?? [])
        }
      }
    } catch {
      setError("Network error while loading organisation.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      if (active) await loadAll()
    })()
    return () => {
      active = false
    }
  }, [loadAll])

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault()
    if (!canManage || savingSettings) return
    setSavingSettings(true)
    setError(null)
    setSuccess(null)
    try {
      const res = await fetch("/api/organisations/current", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: orgName.trim(),
          currency: currency.trim().toUpperCase(),
          expectedOrganisationId: org?.id,
        }),
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to update settings.")
      } else {
        setSuccess("Organisation settings updated.")
        await loadAll()
      }
    } catch {
      setError("Network error while saving settings.")
    } finally {
      setSavingSettings(false)
    }
  }

  async function handleRoleChange(memberId: string, role: string) {
    setError(null)
    setSuccess(null)
    try {
      const res = await fetch(`/api/organisations/current/members/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to update member role.")
        return
      }
      setSuccess("Member role updated.")
      await loadAll()
    } catch {
      setError("Network error while updating role.")
    }
  }

  async function handleRemoveMember(member: Member) {
    if (!window.confirm(`Remove ${member.name} (${member.email}) from this organisation?`)) return
    setError(null)
    setSuccess(null)
    try {
      const res = await fetch(`/api/organisations/current/members/${member.id}`, {
        method: "DELETE",
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to remove member.")
        return
      }
      setSuccess("Member removed.")
      await loadAll()
    } catch {
      setError("Network error while removing member.")
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault()
    if (!canManage || inviting) return
    setInviting(true)
    setError(null)
    setSuccess(null)
    setLastInviteUrl(null)
    try {
      const res = await fetch("/api/organisations/current/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: inviteEmail.trim(),
          role: inviteRole,
          expectedOrganisationId: org?.id,
        }),
      })
      const data = (await res.json()) as { error?: string; emailSent?: boolean; acceptUrl?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to send invitation.")
      } else {
        setInviteEmail("")
        setSuccess(data.emailSent ? "Invitation email sent." : "Invitation created (email not configured; share the link below).")
        if (data.acceptUrl) setLastInviteUrl(data.acceptUrl)
        await loadAll()
      }
    } catch {
      setError("Network error while creating invitation.")
    } finally {
      setInviting(false)
    }
  }

  async function handleRevokeInvite(invitationId: string) {
    if (!window.confirm("Revoke this pending invitation?")) return
    setError(null)
    try {
      const res = await fetch(`/api/organisations/current/invitations/${invitationId}`, {
        method: "DELETE",
      })
      if (!res.ok) {
        const data = (await res.json()) as { error?: string }
        setError(data.error ?? "Failed to revoke invitation.")
        return
      }
      setSuccess("Invitation revoked.")
      await loadAll()
    } catch {
      setError("Network error while revoking invitation.")
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading organisation...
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
            <CardDescription>You do not have permission to view this organisation.</CardDescription>
          </CardHeader>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Building2 className="h-6 w-6 text-primary" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{org?.name ?? "Organisation"}</h1>
            <p className="text-sm text-muted-foreground">
              Slug: <code className="rounded bg-muted px-1 py-0.5 text-xs">{org?.slug}</code> · Status:{" "}
              <Badge variant="outline" className="capitalize">{org?.status}</Badge> · Your role:{" "}
              <Badge variant="secondary" className="capitalize">{currentRole}</Badge>
            </p>
          </div>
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

      <Card>
        <CardHeader>
          <CardTitle>Organisation details & settings</CardTitle>
          <CardDescription>
            {canManage ? "Update your organisation name and default settings." : "Only owners and administrators can modify settings."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveSettings} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="settings-org-name">Organisation name</Label>
              <Input
                id="settings-org-name"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                disabled={!canManage || savingSettings}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="settings-currency">Currency (ISO 4217)</Label>
              <Input
                id="settings-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                maxLength={3}
                disabled={!canManage || savingSettings}
                required
              />
            </div>
            {settings && (
              <div className="text-xs text-muted-foreground sm:col-span-2">
                Fiscal year start month: {settings.fiscalYearStart} · Data mode: {settings.dataMode} · AI:{" "}
                {settings.aiEnabled ? "Enabled" : "Disabled"}
              </div>
            )}
            {canManage && (
              <div className="sm:col-span-2">
                <Button type="submit" disabled={savingSettings}>
                  {savingSettings ? "Saving..." : "Save settings"}
                </Button>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {members.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-primary" />
              <CardTitle>Members ({members.length})</CardTitle>
            </div>
            <CardDescription>Manage organisation-scoped roles and membership.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y">
              {members.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-medium">{m.name}</p>
                    <p className="text-xs text-muted-foreground">{m.email}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {canManage ? (
                      <>
                        <Select
                          value={m.role}
                          onValueChange={(val) => {
                            if (val) void handleRoleChange(m.id, val)
                          }}
                          disabled={m.role === "owner" && currentRole !== "owner"}
                        >
                          <SelectTrigger className="w-36" data-testid={`member-role-${m.email}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ASSIGNABLE_ROLES.map((r) => (
                              <SelectItem
                                key={r}
                                value={r}
                                disabled={r === "owner" && currentRole !== "owner"}
                              >
                                <span className="capitalize">{r}</span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRemoveMember(m)}
                          disabled={m.role === "owner" && currentRole !== "owner"}
                          aria-label={`Remove ${m.name}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </>
                    ) : (
                      <Badge variant="secondary" className="capitalize">{m.role}</Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <MailPlus className="h-5 w-5 text-primary" />
              <CardTitle>Invitations</CardTitle>
            </div>
            <CardDescription>Invite people by email to join this organisation.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleInvite} className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px] flex-1 space-y-1.5">
                <Label htmlFor="invite-email">Email</Label>
                <Input
                  id="invite-email"
                  type="email"
                  placeholder="colleague@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                  disabled={inviting}
                />
              </div>
              <div className="w-40 space-y-1.5">
                <Label>Role</Label>
                <Select value={inviteRole} onValueChange={(val) => { if (val) setInviteRole(val) }} disabled={inviting}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASSIGNABLE_ROLES.filter((r) => r !== "owner" || currentRole === "owner").map((r) => (
                      <SelectItem key={r} value={r}>
                        <span className="capitalize">{r}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={inviting}>
                {inviting ? "Sending..." : "Send invite"}
              </Button>
            </form>

            {lastInviteUrl && (
              <div className="rounded-md border bg-muted/40 p-3 text-xs">
                <p className="font-medium">Invitation link:</p>
                <code className="break-all">{lastInviteUrl}</code>
              </div>
            )}

            {invitations.length > 0 && (
              <div className="divide-y pt-2">
                {invitations.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <div>
                      <span className="font-medium">{inv.email}</span>{" "}
                      <Badge variant="outline" className="ml-1 capitalize">{inv.role}</Badge>{" "}
                      <Badge variant="secondary" className="ml-1 capitalize">{inv.status}</Badge>
                    </div>
                    {inv.status === "pending" && (
                      <Button variant="ghost" size="sm" onClick={() => handleRevokeInvite(inv.id)}>
                        Revoke
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
