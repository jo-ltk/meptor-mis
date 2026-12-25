"use client"

import { useState } from "react"
import { CheckIcon } from "lucide-react"
import { toast } from "sonner"
import { apiRequest } from "@/lib/api-client"
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"

export type SwitcherOrg = {
  organisationId: string
  slug: string
  name: string
  role: string
  isDefault: boolean
}

/** The organisations in the user menu. Only for people who belong to more than one: the others have nothing to switch. */
export function OrganisationMenuItems({
  organisations,
  activeOrganisationId,
}: {
  organisations: SwitcherOrg[]
  activeOrganisationId: string | null
}) {
  const [switching, setSwitching] = useState(false)
  if (organisations.length < 2) return null

  async function handleSwitch(organisationId: string) {
    if (organisationId === activeOrganisationId || switching) return
    setSwitching(true)
    // The server re-checks membership before switching; the shared client keeps the call same-origin with the session cookie.
    const r = await apiRequest("/organisations/switch", { method: "POST", body: { organisationId } })
    if (!r.ok) {
      toast.error(r.error)
      setSwitching(false)
      return
    }
    // A full reload re-renders everything for the new organisation; a router.refresh() first would only render it twice.
    window.location.reload()
  }

  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>Organisations</DropdownMenuLabel>
        {organisations.map((org) => {
          const isActive = org.organisationId === activeOrganisationId
          return (
            <DropdownMenuItem
              key={org.organisationId}
              closeOnSelect={false}
              disabled={switching}
              aria-current={isActive || undefined}
              onSelect={() => void handleSwitch(org.organisationId)}
              className="justify-between"
              data-testid={`org-option-${org.slug}`}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{org.name}</span>
                <span className="truncate text-xs text-muted-foreground capitalize">{org.role}</span>
              </span>
              {isActive && <CheckIcon className="text-primary" aria-hidden />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  )
}
