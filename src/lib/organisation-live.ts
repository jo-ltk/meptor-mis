/**
 * Member and invitation changes just saved on the Organisation page, laid over the server's rows until a refreshed page holds them, so the
 * lists and the counts on the Overview tab follow at once. Pure, so it is tested against the rows the page really loads.
 */
import type { OrganisationInvitationRow, OrganisationMemberRow } from "@/lib/organisation-page-data"

export type OrganisationChange =
  | { kind: "role"; role: string }
  | { kind: "removed" }
  /** A new invitation, with its latest status (it can be revoked before the refreshed list shows it). */
  | { kind: "invited"; row: OrganisationInvitationRow }
  | { kind: "revoked" }
/** By member or invitation id. */
export type OrganisationChanges = ReadonlyMap<string, OrganisationChange>

export function liveMembers(rows: readonly OrganisationMemberRow[], changes: OrganisationChanges): OrganisationMemberRow[] {
  return rows
    .filter((m) => changes.get(m.id)?.kind !== "removed")
    .map((m) => {
      const c = changes.get(m.id)
      return c?.kind === "role" ? { ...m, role: c.role } : m
    })
}

/** Newest first, like the server's list. */
export function liveInvitations(rows: readonly OrganisationInvitationRow[], changes: OrganisationChanges): OrganisationInvitationRow[] {
  const listed = new Set(rows.map((i) => i.id))
  const added = [...changes.values()].flatMap((c) => (c.kind === "invited" && !listed.has(c.row.id) ? [c.row] : [])).reverse()
  return [
    ...added,
    ...rows.map((i) => {
      const c = changes.get(i.id)
      return c?.kind === "revoked" ? { ...i, status: "revoked" } : c?.kind === "invited" ? { ...i, status: c.row.status } : i
    }),
  ]
}

export const pendingInvitations = (rows: readonly OrganisationInvitationRow[]) => rows.filter((i) => i.status === "pending").length

/** Whether the loaded rows hold the change (or can never show it, on another page of the list). */
export function organisationChangeConfirmed(
  id: string,
  change: OrganisationChange,
  members: readonly OrganisationMemberRow[],
  invitations: { rows: readonly OrganisationInvitationRow[]; firstPage: boolean } | null,
): boolean {
  if (change.kind === "removed") return !members.some((m) => m.id === id)
  if (change.kind === "role") return (members.find((m) => m.id === id)?.role ?? change.role) === change.role
  const row = invitations?.rows.find((i) => i.id === id)
  if (change.kind === "revoked") return row?.status !== "pending"
  return row ? row.status === change.row.status : !invitations?.firstPage
}
