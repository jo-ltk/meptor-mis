"use client"

import { useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { followableCategories, type LeadType } from "@/lib/domain"
import { closeTip } from "@/lib/next-step-tip"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { countsWithout, type LeadQuery, type LeadRow, type LeadStage } from "@/lib/recruitment/lead-view"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { leadDetailQuery, type LeadDetail } from "./lead-detail"
import { useRedrawAfterSave } from "@/lib/page-drawn"

/** What the server gives every record list (lead-desk.tsx). */
export type LeadListData<R extends LeadRow, S> = {
  rows: R[]
  archived: R[]
  archivedMore: boolean
  total: number
  query: LeadQuery
  counts: Record<string, number>
  categories: Partial<Record<string, readonly string[]>>
  stages: LeadStage[]
  owners: string[]
  /** Set when the list is limited to one period (opened from a report, or the period of an Ads page). */
  period: string | null
  /** The page's own query string, for links that keep the other filters. */
  params: Record<string, string>
  links: { page: string; clear: string; anyDate: string; add: string; import: string | null }
  today: string
  overdueIncludesOnHold: boolean
  focusId?: string
  /** Where the record named in the address goes on: "follow-up", "jobs", or one shared CV (lib/next-step-tip.ts). */
  focusOn?: string
  suggestions: S
  canEdit: boolean
  canArchive: boolean
  menu: React.ReactNode
  pager: React.ReactNode
}

type Opened = { id: string; name?: string; tab?: string; edit?: string; goOn?: string; nonce: number }
export type Quick<R> = { kind: "stage"; row: R; stageId?: number; step?: string } | { kind: "follow-up"; row: R }

/** Everything a record list does: narrow while typing, open a record, and show a saved change before the page has caught up. */
export function useLeadList<R extends LeadRow, S>(
  data: LeadListData<R, S>,
  own: {
    type: LeadType
    /** What typing narrows besides the shared columns. */
    text: (row: R) => (string | null)[]
    rowOf: (detail: LeadDetail, known?: R) => R
  },
) {
  const { rows: served, query, focusId, focusOn, today } = data
  const focus = focusId && `${focusId}:${focusOn ?? ""}`
  const router = useRouter()
  const redraw = useRedrawAfterSave()
  const pathname = usePathname()
  const queryClient = useQueryClient()
  const recordsChanged = useRecordsChanged()
  const [opened, setOpened] = useState<Opened | null>(null)
  // Numbered, so that a popup still saving behind the screen is never taken for the next one.
  const [quickAt, setQuickAt] = useState<{ quick: Quick<R>; nonce: number } | null>(null)
  const quick = quickAt?.quick ?? null
  const setQuick = (next: Quick<R> | null) => setQuickAt((x) => (next ? { quick: next, nonce: (x?.nonce ?? 0) + 1 } : null))
  const [seenFocus, setSeenFocus] = useState<string | undefined>(undefined)
  const [typed, setTyped] = useState(query.search)
  const [seenSearch, setSeenSearch] = useState(query.search)

  // `?lead=<id>`: links from search, vacancies, follow-ups, the assistant and a record just added.
  if (focus !== seenFocus) {
    setSeenFocus(focus)
    if (focusId)
      setOpened({
        id: focusId,
        name: served.find((r) => r.id === focusId)?.name,
        tab: focusOn && focusOn !== "follow-up" ? "jobs" : undefined,
        goOn: focusOn,
        nonce: 0,
      })
  }
  if (query.search !== seenSearch) {
    setSeenSearch(query.search)
    setTyped(query.search)
  }

  // A saved change shows at once; the copy with the later version wins until the page itself has caught up.
  const [latest, setLatest] = useState<Record<string, R>>({})
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [seenRows, setSeenRows] = useState(served)
  if (served !== seenRows) {
    setSeenRows(served)
    if (hidden.size) setHidden(unconfirmedHides(hidden, served))
  }
  const newer = (r: R) => (latest[r.id]?.version ?? "") > r.version
  useRefreshUntilConfirmed(
    router,
    served.some((r) => hidden.has(r.id) || newer(r)),
    45_000,
  )
  // A follow-up still on its way to the server: the new date, shown until the save answers.
  const [planned, setPlanned] = useState<Record<string, string | null>>({})
  const current = (r: R) => {
    const x = newer(r) ? latest[r.id] : r
    return planned[r.id] === undefined ? x : { ...x, nextFollowUp: planned[r.id] }
  }
  /** Shows the new date on the row and in the open record at once. Call the result when the save has answered. */
  function planFollowUp(row: R, nextFollowUp: string | null) {
    setPlanned((p) => ({ ...p, [row.id]: nextFollowUp }))
    const { queryKey } = leadDetailQuery(row.id, own.type)
    queryClient.setQueryData<LeadDetail | null>(queryKey, (d) => (d ? { ...d, lead: { ...d.lead, nextFollowUp } } : d))
    return (saved: boolean) => {
      setPlanned((p) => Object.fromEntries(Object.entries(p).filter(([id]) => id !== row.id)))
      if (!saved) void queryClient.invalidateQueries({ queryKey })
    }
  }
  const keep = (row: R) => {
    setLatest((x) => ({ ...x, [row.id]: row }))
    if (row.nextFollowUp) closeTip(row.id)
  }

  // Typed but not answered yet: narrow what is on screen at once. The server's answer then replaces it.
  const pendingText = typed.trim().toLowerCase()
  const waiting = pendingText !== query.search.toLowerCase()
  const digits = /^\+?[0-9\s().\-/]+$/.test(pendingText) ? pendingText.replace(/\D/g, "") : ""
  const rows = served
    .filter((r) => !hidden.has(r.id))
    .map(current)
    .filter(
      (r) =>
        !waiting ||
        !pendingText ||
        [r.name, r.location, r.assignedTo, r.stage, r.externalId, ...own.text(r)].some((v) => v?.toLowerCase().includes(pendingText)) ||
        (digits.length >= 4 && !!r.phone?.replace(/\D/g, "").includes(digits)),
    )

  function close() {
    setOpened(null)
    const url = new URL(window.location.href)
    if (!url.searchParams.has("lead")) return
    url.searchParams.delete("lead")
    url.searchParams.delete("open")
    router.replace(`${pathname}${url.search}`, { scroll: false })
  }

  /** After a quick action: the row, the open record and everything else that shows it. */
  function savedQuick(row: R) {
    keep(row)
    const { queryKey } = leadDetailQuery(row.id, own.type)
    queryClient.setQueryData<LeadDetail | null>(queryKey, (d) =>
      d ? { ...d, lead: { ...d.lead, stageId: row.stageId, stage: row.stage, assignedTo: row.assignedTo, nextFollowUp: row.nextFollowUp, version: row.version } } : d,
    )
    recordsChanged()
    // The history, the notes and the dates that the save filled in.
    void queryClient.invalidateQueries({ queryKey })
  }

  const isDue = (r: R) =>
    !!r.nextFollowUp && r.nextFollowUp <= today && (followableCategories(data.overdueIncludesOnHold) as string[]).includes(r.stageCategory)
  const gone = served.filter((r) => hidden.has(r.id))

  const known = opened ? [...served, ...data.archived].map(current).find((r) => r.id === opened.id) : undefined
  return {
    ...data,
    type: own.type,
    rows,
    // The tabs count an archived record out together with its row.
    counts: gone.length ? countsWithout(data.counts, data.categories, gone, isDue) : data.counts,
    waiting,
    onTyping: setTyped,
    quick,
    quickNonce: quickAt?.nonce,
    setQuick,
    savedQuick,
    planFollowUp,
    opened,
    known,
    open: (row: R, more: Pick<Opened, "tab" | "edit"> = {}) =>
      setOpened((o) => ({ id: row.id, name: row.name, ...more, nonce: (o?.nonce ?? 0) + 1 })),
    prefetch: (id: string) => void queryClient.prefetchQuery(leadDetailQuery(id, own.type)),
    isDue,
    /** What did not change the record itself (vacancies, shared CVs): read it, and the list behind, again. */
    refresh: () => {
      recordsChanged()
      redraw()
    },
    /** How the open record (lead-profile.tsx) talks to the list. */
    profile: {
      type: own.type,
      name: known?.name ?? opened?.name,
      today,
      stages: data.stages,
      canEdit: data.canEdit,
      canArchive: data.canArchive,
      rowOf: (detail: LeadDetail) => own.rowOf(detail, known),
      onClose: close,
      onStage: (row: R, stageId?: number, step?: string) => setQuick({ kind: "stage", row, stageId, step }),
      onFollowUp: (row: R) => setQuick({ kind: "follow-up", row }),
      onSaved: keep,
      onArchived: (id: string) => {
        setHidden((h) => new Set(h).add(id))
        closeTip(id)
        close()
        redraw()
      },
    },
  }
}
export type LeadListState<R extends LeadRow, S> = ReturnType<typeof useLeadList<R, S>>
