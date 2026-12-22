"use client"

import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { HeroChip, PageHero } from "@/components/page-hero"
import { BdCursorPager } from "@/components/business-development/shared"
import type { ArchivedBdRow } from "@/lib/business-development/archive"
import { ArchivedTable, type ArchivedRow } from "./archived-table"
import { BdArchivedTable } from "./bd-archived-table"

type Pager = {
  /** Archived records on every page. */
  total: number
  prevCursor: string | null
  nextCursor: string | null
  params: Record<string, string | string[] | undefined>
  cursorParam?: string
}

type Props = { tabs: ReactNode; intro: ReactNode; pager: Pager } & (
  | { variant: "recruitment"; data: ArchivedRow[] }
  | { variant: "business"; data: ArchivedBdRow[] }
)

/**
 * Archived page shell that owns the "Archived records" chip and the pager count, so restoring or
 * deleting a record (including a whole BD cascade) updates every count at once. Before this the chip and
 * pager were server-rendered outside the table: the row vanished optimistically but the counts stayed
 * stale until the refresh landed (and looked wrong whenever that refresh was slow).
 */
export function ArchivedShell(props: Props) {
  const router = useRouter()
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set())
  // Keep the optimistic removal until fresh rows confirm it (the id is gone). Clearing on any
  // new payload let a stale refresh resurrect the row and its count (TEST17).
  const [seenData, setSeenData] = useState(props.data)
  if (props.data !== seenData) {
    setSeenData(props.data)
    const keep = unconfirmedHides(removedIds, props.data)
    if (keep !== removedIds) setRemovedIds(keep)
  }
  useRefreshUntilConfirmed(router, removedIds.size > 0)
  const visible = props.data.filter((r) => !removedIds.has(r.id)).length
  // Every page together, the same number as in "Showing 1–20 of 37 records". It counted this page only and called 20 rows "37".
  const total = Math.max(visible, props.pager.total - (props.data.length - visible))
  // One count only. With further pages on the server its pager counts; otherwise the table does ("1–20 of 37 records"). Both together read
  // "Showing 37" and "1–20 of 37" for the same list.
  const serverPaged = !!(props.pager.prevCursor || props.pager.nextCursor)
  // The pager count follows the table's search box: it said "Showing 18" under one matching row.
  const [matching, setMatching] = useState<number | null>(null)
  const onRemoved = (ids: string[]) => setRemovedIds((h) => new Set([...h, ...ids]))
  return (
    <>
      <PageHero
        eyebrow="Administration"
        title="Archived records"
        chips={<HeroChip label="Archived records" value={total.toLocaleString("en-IN")} />}
      />
      {props.tabs}
      {props.intro}
      {props.variant === "business" ? (
        <BdArchivedTable data={props.data} onRemoved={onRemoved} onFilteredCount={setMatching} serverPaged={serverPaged} />
      ) : (
        <ArchivedTable data={props.data} onRemoved={onRemoved} onFilteredCount={setMatching} serverPaged={serverPaged} />
      )}
      {serverPaged && (
        <BdCursorPager
          total={total}
          shown={matching ?? visible}
          start={matching !== null && matching < visible ? null : undefined}
          prevCursor={props.pager.prevCursor}
          nextCursor={props.pager.nextCursor}
          params={props.pager.params}
          path="/dashboard/admin/archived"
          cursorParam={props.pager.cursorParam}
        />
      )}
    </>
  )
}
