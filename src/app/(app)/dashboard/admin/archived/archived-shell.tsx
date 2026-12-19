"use client"

import { useState, type ReactNode } from "react"
import { HeroChip, PageHero } from "@/components/page-hero"
import { BdCursorPager } from "@/components/business-development/shared"
import type { ArchivedBdRow } from "@/lib/business-development/archive"
import { ArchivedTable, type ArchivedRow } from "./archived-table"
import { BdArchivedTable } from "./bd-archived-table"

type Pager = {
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
 * Archived page shell that owns the "Archived on this page" chip and the pager count, so restoring or
 * deleting a record (including a whole BD cascade) updates every count at once. Before this the chip and
 * pager were server-rendered outside the table: the row vanished optimistically but the counts stayed
 * stale until the refresh landed (and looked wrong whenever that refresh was slow).
 */
export function ArchivedShell(props: Props) {
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set())
  // Fresh server rows supersede the optimistic removal (a record re-archived later must count again).
  const [seenData, setSeenData] = useState(props.data)
  if (props.data !== seenData) {
    setSeenData(props.data)
    if (removedIds.size) setRemovedIds(new Set())
  }
  const visible = props.data.filter((r) => !removedIds.has(r.id)).length
  const onRemoved = (ids: string[]) => setRemovedIds((h) => new Set([...h, ...ids]))
  return (
    <>
      <PageHero
        eyebrow="Administration"
        title="Archived records"
        chips={<HeroChip label="Archived on this page" value={visible.toLocaleString("en-IN")} />}
      />
      {props.tabs}
      {props.intro}
      {props.variant === "business" ? (
        <BdArchivedTable data={props.data} onRemoved={onRemoved} />
      ) : (
        <ArchivedTable data={props.data} onRemoved={onRemoved} />
      )}
      <BdCursorPager
        shown={visible}
        prevCursor={props.pager.prevCursor}
        nextCursor={props.pager.nextCursor}
        params={props.pager.params}
        path="/dashboard/admin/archived"
        cursorParam={props.pager.cursorParam}
      />
    </>
  )
}
