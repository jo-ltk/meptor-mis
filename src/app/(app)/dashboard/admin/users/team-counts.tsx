"use client"

/**
 * The Members / Invited / Deactivated chips are server-rendered; the team table changes at once. The table reports how its rows differ
 * from the server's own, and the chips move by that much, so once the refreshed rows arrive the difference is nought.
 */
import { createContext, useContext, useMemo, useState } from "react"
import { HeroChip } from "@/components/page-hero"
import { NO_TEAM_CHANGE, type TeamCounts } from "@/lib/team/counts"

const TeamCountsContext = createContext<{ delta: TeamCounts; report: (delta: TeamCounts) => void }>({
  delta: NO_TEAM_CHANGE,
  report: () => {},
})

export function TeamCountsProvider({ children }: { children: React.ReactNode }) {
  const [delta, setDelta] = useState(NO_TEAM_CHANGE)
  const value = useMemo(
    () => ({
      delta,
      report: (next: TeamCounts) =>
        setDelta((old) =>
          old.members === next.members && old.invited === next.invited && old.deactivated === next.deactivated ? old : next,
        ),
    }),
    [delta],
  )
  return <TeamCountsContext.Provider value={value}>{children}</TeamCountsContext.Provider>
}

export const useReportTeamCounts = () => useContext(TeamCountsContext).report

export function TeamCountChips({ server }: { server: TeamCounts }) {
  const { delta } = useContext(TeamCountsContext)
  const n = (key: keyof TeamCounts) => Math.max(server[key] + delta[key], 0)
  return (
    <>
      <HeroChip label="Members" value={n("members").toLocaleString("en-IN")} />
      {n("invited") > 0 && <HeroChip label="Invited" value={n("invited").toLocaleString("en-IN")} tone="warning" />}
      {n("deactivated") > 0 && <HeroChip label="Deactivated" value={n("deactivated").toLocaleString("en-IN")} />}
    </>
  )
}
