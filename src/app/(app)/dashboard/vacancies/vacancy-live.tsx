"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { formatDate } from "@/lib/dates"
import { VACANCY_STATUS_LABEL, type VacancyStatus } from "@/lib/domain"
import { formatInt } from "@/lib/format"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { VacancySearchItem } from "./vacancy-search"
import { mergeVacancies, openFigures, unconfirmedChanges, type VacancySummary } from "./vacancy-live-state"

type Live = {
  list: VacancySummary[]
  added: VacancySummary[]
  /** Show a saved vacancy now; the refreshed page confirms it. */
  saved: (v: VacancySummary) => void
  /** Show a new status now. */
  statusChanged: (id: string, status: string, closedDate: string) => void
  /** Deleted here: off the list and out of the counts now. */
  deletedIds: ReadonlySet<string>
  deleted: (id: string) => void
}
const Ctx = createContext<Live | null>(null)
/** Null outside the Vacancies page (the employer record keeps its own copy). */
export const useVacancyLive = () => useContext(Ctx)

/** After this long the server's version is shown even if it differs (someone else changed the vacancy meanwhile). */
const KEEP_MS = 45_000

export function VacancyLive({ vacancies, children }: { vacancies: VacancySummary[]; children: React.ReactNode }) {
  const router = useRouter()
  const [changes, setChanges] = useState<VacancySummary[]>([])
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set())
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
      router.refresh()
    },
    [router],
  )
  const deleted = useCallback(
    (id: string) => {
      setChanges((c) => c.filter((x) => x.id !== id))
      setDeletedIds((ids) => new Set([...ids, id]))
      router.refresh()
    },
    [router],
  )
  const live = useMemo<Live>(() => {
    const list = mergeVacancies(vacancies, changes).filter((v) => !deletedIds.has(v.id))
    return {
      list,
      added: changes.filter((c) => !vacancies.some((v) => v.id === c.id)),
      saved,
      deletedIds,
      deleted,
      statusChanged: (id, status, closedDate) => {
        const current = list.find((v) => v.id === id)
        if (current) saved({ ...current, status, closedDate: closedDate < current.openedDate ? current.openedDate : closedDate })
      },
    }
  }, [vacancies, changes, saved, deletedIds, deleted])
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

/** The vacancy as last saved on this screen, else what the server sent. */
function useVacancyNow(id: string) {
  return useVacancyLive()?.list.find((v) => v.id === id)
}

/** One listed vacancy: leaves the list at once when its new status or employer is not the one being shown. */
export function VacancyGate({
  id,
  filter,
  employerId = "",
  children,
}: {
  id: string
  filter: string
  employerId?: string
  children: React.ReactNode
}) {
  const now = useVacancyNow(id)
  if (useVacancyLive()?.deletedIds.has(id)) return null
  return now && (!inFilter(now.status, filter) || (employerId && now.employerLeadId !== employerId)) ? null : children
}

/** Title, status, employer, positions, location and dates. They were server text, so an edit showed only after a reload. */
export function VacancyCardHeader({ vacancy, children }: { vacancy: VacancySummary; children?: React.ReactNode }) {
  const v = useVacancyNow(vacancy.id) ?? vacancy
  return (
    <CardHeader>
      <CardTitle className="flex flex-wrap items-center gap-2">
        {v.title}
        <VacancyStatusBadge id={v.id} status={v.status} />
        {children}
      </CardTitle>
      <CardDescription>
        {v.employerName} · {v.positions} position{v.positions === 1 ? "" : "s"}
        {v.location ? ` · ${v.location}` : ""} · opened {formatDate(v.openedDate)}
        {v.closedDate ? ` · closed ${formatDate(v.closedDate)}` : ""}
      </CardDescription>
    </CardHeader>
  )
}

export function VacancyRequirements({ vacancy }: { vacancy: VacancySummary }) {
  const v = useVacancyNow(vacancy.id) ?? vacancy
  return v.requirements ? <p className="text-body-sm whitespace-pre-wrap">{v.requirements}</p> : null
}

/** What the live search looks at, with the saved values. */
export function VacancyLiveSearchItem({ vacancy, children }: { vacancy: VacancySummary; children: React.ReactNode }) {
  const v = useVacancyNow(vacancy.id) ?? vacancy
  return <VacancySearchItem text={[v.title, v.employerName, v.location, v.requirements].join("\n")}>{children}</VacancySearchItem>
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
    if (live?.deletedIds.has(id)) return false
    const now = live?.list.find((v) => v.id === id)
    return !now || (inFilter(now.status, filter) && (!employerId || now.employerLeadId === employerId))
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
      <VacancyCardHeader vacancy={v} />
      {v.requirements && (
        <CardContent>
          <VacancyRequirements vacancy={v} />
        </CardContent>
      )}
    </Card>
  ))
}
