"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate } from "@/lib/dates"
import { VACANCY_STATUS_LABEL, type VacancyStatus } from "@/lib/domain"
import { formatInt } from "@/lib/format"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { mergeVacancies, openFigures, unconfirmedChanges, type VacancySummary } from "./vacancy-live-state"

type Live = {
  list: VacancySummary[]
  added: VacancySummary[]
  /** Show a saved vacancy now; the refreshed page confirms it. */
  saved: (v: VacancySummary) => void
  /** Show a new status now. */
  statusChanged: (id: string, status: string, closedDate: string) => void
}
const Ctx = createContext<Live | null>(null)
/** Null outside the Vacancies page (the employer record keeps its own copy). */
export const useVacancyLive = () => useContext(Ctx)

/** After this long the server's version is shown even if it differs (someone else changed the vacancy meanwhile). */
const KEEP_MS = 45_000

export function VacancyLive({ vacancies, children }: { vacancies: VacancySummary[]; children: React.ReactNode }) {
  const router = useRouter()
  const [changes, setChanges] = useState<VacancySummary[]>([])
  const [seen, setSeen] = useState(vacancies)
  if (seen !== vacancies) {
    setSeen(vacancies)
    setChanges((c) => unconfirmedChanges(vacancies, c))
  }
  useRefreshUntilConfirmed(router, changes.length > 0)
  useEffect(() => {
    if (!changes.length) return
    const timer = setTimeout(() => setChanges([]), KEEP_MS)
    return () => clearTimeout(timer)
  }, [changes])
  const saved = useCallback(
    (v: VacancySummary) => {
      setChanges((c) => [v, ...c.filter((x) => x.id !== v.id)])
      router.refresh()
    },
    [router],
  )
  const live = useMemo<Live>(() => {
    const list = mergeVacancies(vacancies, changes)
    return {
      list,
      added: changes.filter((c) => !vacancies.some((v) => v.id === c.id)),
      saved,
      statusChanged: (id, status, closedDate) => {
        const current = list.find((v) => v.id === id)
        if (current) saved({ ...current, status, closedDate: status === "closed" ? closedDate : "" })
      },
    }
  }, [vacancies, changes, saved])
  return <Ctx.Provider value={live}>{children}</Ctx.Provider>
}

export function VacancyCounts() {
  const { open, positions } = openFigures(useVacancyLive()?.list ?? [])
  return (
    <Badge variant="secondary">
      {formatInt(open)} open · {formatInt(positions)} positions
    </Badge>
  )
}

const inFilter = (status: string, filter: string) => filter === "all" || status === filter

/** One listed vacancy: leaves the list at once when its new status is not the one being shown. */
export function VacancyGate({ id, filter, children }: { id: string; filter: string; children: React.ReactNode }) {
  const now = useVacancyLive()?.list.find((v) => v.id === id)
  return now && !inFilter(now.status, filter) ? null : children
}

export function VacancyStatusBadge({ id, status }: { id: string; status: string }) {
  const now = useVacancyLive()?.list.find((v) => v.id === id)?.status ?? status
  return <Badge variant={now === "open" ? "secondary" : "outline"}>{VACANCY_STATUS_LABEL[now as VacancyStatus] ?? now}</Badge>
}

/**
 * Vacancies just added, before the refreshed page lists them with their CVs and suggestions; and the empty message, only while
 * nothing is listed. `shownIds`: what the server put in the list below.
 */
export function VacancyListTop({
  filter,
  employerId,
  shownIds,
  empty,
}: {
  filter: string
  employerId: string
  shownIds: string[]
  empty: React.ReactNode
}) {
  const live = useVacancyLive()
  const added = (live?.added ?? []).filter((v) => inFilter(v.status, filter) && (!employerId || v.employerLeadId === employerId))
  const listed = shownIds.filter((id) => {
    const now = live?.list.find((v) => v.id === id)
    return !now || inFilter(now.status, filter)
  })
  if (!added.length)
    return listed.length ? null : (
      <Card>
        <CardContent className="py-10 text-center text-muted-foreground">
          {shownIds.length ? "No vacancies match this filter." : empty}
        </CardContent>
      </Card>
    )
  return added.map((v) => (
    <Card key={v.id}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {v.title}
          <VacancyStatusBadge id={v.id} status={v.status} />
        </CardTitle>
        <CardDescription>
          {v.employerName} · {v.positions} position{v.positions === 1 ? "" : "s"}
          {v.location ? ` · ${v.location}` : ""} · opened {formatDate(v.openedDate)}
        </CardDescription>
      </CardHeader>
      {v.requirements && (
        <CardContent>
          <p className="text-body-sm whitespace-pre-wrap">{v.requirements}</p>
        </CardContent>
      )}
    </Card>
  ))
}
