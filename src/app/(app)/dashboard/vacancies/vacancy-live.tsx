"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { formatInt } from "@/lib/format"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { mergeVacancies, NO_REST, openFigures, unconfirmedChanges, type VacancyRest, type VacancySummary } from "./vacancy-live-state"
import { useRedrawAfterSave } from "@/lib/page-drawn"

type Live = {
  list: VacancySummary[]
  rest: VacancyRest
  added: VacancySummary[]
  /** Show a saved vacancy now; the refreshed page confirms it. */
  saved: (v: VacancySummary) => void
  /** Show a new status now. */
  statusChanged: (id: string, status: string, closedDate: string, updatedAt?: string) => void
  /** Deleted here: off the list and out of the counts now. */
  deletedIds: ReadonlySet<string>
  deleted: (id: string) => void
  /** The add form, opened by the button in the page header and drawn by the list. */
  adding: boolean
  setAdding: (adding: boolean) => void
}
const Ctx = createContext<Live | null>(null)
/** Null outside the Vacancies page (the employer record keeps its own copy). */
export const useVacancyLive = () => useContext(Ctx)

/** After this long the server's version is shown even if it differs (someone else changed the vacancy meanwhile). */
const KEEP_MS = 45_000

export function VacancyLive({
  vacancies,
  rest = NO_REST,
  children,
}: {
  /** The vacancies on screen and the ones changed last: a save made here is confirmed by them. */
  vacancies: VacancySummary[]
  /** All the others. */
  rest?: VacancyRest
  children: React.ReactNode
}) {
  const router = useRouter()
  const redraw = useRedrawAfterSave()
  const [changes, setChanges] = useState<VacancySummary[]>([])
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set())
  const [adding, setAdding] = useState(false)
  const [seen, setSeen] = useState(vacancies)
  if (seen !== vacancies) {
    setSeen(vacancies)
    setChanges((c) => unconfirmedChanges(vacancies, c))
    setDeletedIds((ids) => unconfirmedHides(ids, vacancies))
  }
  useRefreshUntilConfirmed(router, changes.length > 0 || deletedIds.size > 0)
  useEffect(() => {
    if (!changes.length && !deletedIds.size) return
    const timer = setTimeout(() => {
      setChanges([])
      setDeletedIds(new Set())
    }, KEEP_MS)
    return () => clearTimeout(timer)
  }, [changes, deletedIds])
  const saved = useCallback(
    (sent: VacancySummary) => {
      // An open vacancy has no closing date; the server clears it too.
      const v = sent.status === "closed" ? sent : { ...sent, closedDate: "" }
      setChanges((c) => [v, ...c.filter((x) => x.id !== v.id)])
      redraw()
    },
    [redraw],
  )
  const deleted = useCallback(
    (id: string) => {
      setChanges((c) => c.filter((x) => x.id !== id))
      setDeletedIds((ids) => new Set([...ids, id]))
      redraw()
    },
    [redraw],
  )
  const live = useMemo<Live>(() => {
    const list = mergeVacancies(vacancies, changes).filter((v) => !deletedIds.has(v.id))
    return {
      list,
      rest,
      added: changes.filter((c) => !vacancies.some((v) => v.id === c.id)),
      saved,
      deletedIds,
      deleted,
      adding,
      setAdding,
      statusChanged: (id, status, closedDate, updatedAt) => {
        const current = list.find((v) => v.id === id)
        if (current) saved({ ...current, status, updatedAt, closedDate: closedDate < current.openedDate ? current.openedDate : closedDate })
      },
    }
  }, [vacancies, rest, changes, saved, deletedIds, deleted, adding])
  return <Ctx.Provider value={live}>{children}</Ctx.Provider>
}

export function VacancyCounts() {
  const { list, rest } = useVacancyLive() ?? { list: [], rest: NO_REST }
  const shown = openFigures(list)
  const open = shown.open + rest.open
  const positions = shown.positions + rest.positions
  return (
    <Badge variant="secondary">
      {formatInt(open)} open · {formatInt(positions)} position{positions === 1 ? "" : "s"}
    </Badge>
  )
}
