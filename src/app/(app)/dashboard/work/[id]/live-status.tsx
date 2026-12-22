"use client"

/** A saved work status shows in the page header at once, without waiting for the refreshed page. */
import { createContext, useContext, useMemo, useState } from "react"

type Saved = { from: string; to: string } | null
type Ctx = { status: string; saved: (to: string) => void }
const StatusContext = createContext<Ctx | null>(null)

export function WorkStatusProvider({ status, children }: { status: string; children: React.ReactNode }) {
  const [change, setChange] = useState<Saved>(null)
  // The saved value only stands in while the server still sends the status it replaced.
  const shown = change && change.from === status ? change.to : status
  const value = useMemo(() => ({ status: shown, saved: (to: string) => setChange({ from: status, to }) }), [shown, status])
  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>
}

export const useWorkStatus = () => useContext(StatusContext)

export function LiveWorkStatus() {
  return <>{useContext(StatusContext)?.status}</>
}
