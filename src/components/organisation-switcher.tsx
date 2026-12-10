"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Building2, Check, ChevronsUpDown, Loader2, Plus, Settings } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export type SwitcherOrg = {
  organisationId: string
  slug: string
  name: string
  role: string
  isDefault: boolean
}

export function OrganisationSwitcher({
  organisations,
  activeOrganisationId,
}: {
  organisations: SwitcherOrg[]
  activeOrganisationId: string | null
}) {
  const router = useRouter()
  const [switchingId, setSwitchingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const active = organisations.find((o) => o.organisationId === activeOrganisationId) ?? organisations[0] ?? null
  const canManage = active?.role === "owner" || active?.role === "admin"

  async function handleSwitch(organisationId: string) {
    if (organisationId === active?.organisationId || switchingId) return
    setSwitchingId(organisationId)
    setError(null)
    try {
      const res = await fetch("/api/organisations/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organisationId }),
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to switch organisation.")
        setSwitchingId(null)
        return
      }
      router.refresh()
      window.location.reload()
    } catch {
      setError("Network error while switching organisation.")
      setSwitchingId(null)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger
          className="inline-flex h-8 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-left text-sm font-normal hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
          data-testid="org-switcher-trigger"
          disabled={switchingId !== null}
        >
          <span className="flex min-w-0 items-center gap-2">
            {switchingId ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate font-medium">
              {active ? active.name : "No organisation"}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {active && (
              <Badge variant="secondary" className="text-[10px] capitalize">
                {active.role}
              </Badge>
            )}
            <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">Organisations</div>
          <DropdownMenuSeparator />
          {organisations.length === 0 ? (
            <DropdownMenuItem disabled>No active organisations</DropdownMenuItem>
          ) : (
            organisations.map((org) => {
              const isActive = org.organisationId === active?.organisationId
              return (
                <DropdownMenuItem
                  key={org.organisationId}
                  onClick={() => handleSwitch(org.organisationId)}
                  className="flex items-center justify-between gap-2"
                  data-testid={`org-option-${org.slug}`}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{org.name}</span>
                    <span className="truncate text-xs text-muted-foreground capitalize">{org.role}</span>
                  </span>
                  {isActive && <Check className="h-4 w-4 shrink-0 text-primary" />}
                </DropdownMenuItem>
              )
            })
          )}
          <DropdownMenuSeparator />
          {canManage && (
            <DropdownMenuItem onClick={() => router.push("/dashboard/admin/organisation")} className="flex items-center gap-2">
              <Settings className="h-4 w-4" />
              <span>Organisation settings</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => router.push("/dashboard/onboarding")} className="flex items-center gap-2">
            <Plus className="h-4 w-4" />
            <span>Create organisation</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
