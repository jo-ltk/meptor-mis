/** The team page's chips, and how far rows changed in the browser are ahead of the server's. */
export type TeamCounts = { members: number; invited: number; deactivated: number }
type Row = { kind: "member" | "invitation"; id: string; userId?: string; status: string }

export const NO_TEAM_CHANGE: TeamCounts = { members: 0, invited: 0, deactivated: 0 }

function countTeam(rows: readonly Row[]): TeamCounts {
  // One row per person, as the table lists them.
  const members = new Map(rows.filter((r) => r.kind === "member").map((r) => [r.userId ?? r.id, r.status]))
  return {
    members: members.size,
    deactivated: [...members.values()].filter((status) => status === "deactivated").length,
    invited: rows.filter((r) => r.kind === "invitation" && r.status === "pending").length,
  }
}

export function teamCountChange(server: readonly Row[], shown: readonly Row[]): TeamCounts {
  const a = countTeam(server)
  const b = countTeam(shown)
  return { members: b.members - a.members, invited: b.invited - a.invited, deactivated: b.deactivated - a.deactivated }
}
