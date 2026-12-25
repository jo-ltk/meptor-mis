"use client"

import { UserRoundCheckIcon } from "lucide-react"
import { SelectField, type Option } from "@/components/form/form-kit"

export const teamOptions = (team: readonly string[] = []): Option[] => team.map((name) => ({ value: name, label: name }))

/** "Assigned to" on every recruitment and HR record: a list of the real team, never free text. */
export function AssigneeField({ team = [], value = "", className }: { team?: readonly string[]; value?: string | null; className?: string }) {
  const now = value?.trim() ?? ""
  // An older import can name someone who is not in the team: shown, so that saving something else does not wipe it.
  const old = now && !team.includes(now) ? [{ value: now, label: `${now} (not in your team)` }] : []
  return (
    <SelectField
      name="assignedTo"
      label="Assigned to"
      icon={UserRoundCheckIcon}
      placeholder="Choose a team member"
      emptyLabel="Nobody yet"
      options={[...old, ...teamOptions(team)]}
      defaultValue={now}
      className={className}
    />
  )
}
