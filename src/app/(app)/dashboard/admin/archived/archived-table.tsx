"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"
import { DataTable } from "@/components/data-table"
import { confirmDialog } from "@/components/confirm-dialog"
import { TypeBadge } from "@/components/sdk/type-badge"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/dates"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { deleteArchivedLead, restoreLead } from "../../leads-actions"

export type ArchivedRow = {
  id: string
  leadType: string
  name: string
  externalId: string | null
  enquiryDate: string
  stage: string
  archivedAt: string | null
  archiveReason: string | null
  archivedBy: string | null
}

function RestoreButton({ row, onRestored }: { row: ArchivedRow; onRestored: (ids: string[]) => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={`Restore ${row.name}`}
      aria-busy={busy}
      disabled={busy}
      onClick={async () => {
        const ok = await confirmDialog({
          title: `Restore ${row.name}?`,
          description: `The record returns to its list and to every report, at its current stage (${row.stage}).`,
          confirmLabel: "Restore record",
        })
        if (!ok) return
        setBusy(true)
        const r = await restoreLead({ id: row.id })
        setBusy(false)
        if (r.ok) {
          onRestored([row.id]) // leave the list (and the page count) at once; the refresh confirms it
          toast.success("Record restored.", { id: "lead-record", description: "It is back in its usual list." })
          router.refresh()
        } else toast.error(r.error, { id: "lead-record" })
      }}
    >
      {busy ? "Restoring…" : "Restore"}
    </Button>
  )
}

/** What goes with a record when it is deleted for good. */
const DELETE_NOTE: Record<string, string> = {
  candidate: "The candidate, their stage history and their vacancy submissions are deleted for good.",
  employer: "The employer, their stage history, vacancies and candidate submissions are deleted for good.",
  hr_service: "The HR-service record, its details and stage history are deleted for good.",
}

function DeleteButton({ row, onDeleted }: { row: ArchivedRow; onDeleted: (ids: string[]) => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="outline"
      size="sm"
      className="text-destructive hover:bg-destructive/10"
      aria-label={`Permanently delete ${row.name}`}
      aria-busy={busy}
      disabled={busy}
      onClick={async () => {
        const ok = await confirmDialog({
          title: `Permanently delete ${row.name}?`,
          description: `${DELETE_NOTE[row.leadType] ?? "The record is deleted for good."} Income entries are kept but no longer linked. This cannot be undone. The audit log keeps a record of this deletion.`,
          confirmLabel: "Delete permanently",
          destructive: true,
        })
        if (!ok) return
        setBusy(true)
        const r = await deleteArchivedLead({ id: row.id })
          .catch(() => ({
            ok: false as const,
            error: "Deleting could not be confirmed. Check your connection, then reload the page and try again.",
          }))
          .finally(() => setBusy(false))
        if (r.ok) {
          onDeleted([row.id])
          toast.success("Record permanently deleted.", { id: "lead-record" })
          router.refresh()
        } else toast.error(r.error, { id: "lead-record" })
      }}
    >
      {busy ? "Deleting…" : "Delete"}
    </Button>
  )
}

/** Phones: one card per record, with both actions below the text so neither is cut at the screen edge. */
export function ArchivedCard({ row, onRemoved }: { row: ArchivedRow; onRemoved: (ids: string[]) => void }) {
  return (
    <div className="space-y-2">
      <div className="min-w-0">
        <div className="font-medium wrap-break-word">{row.name}</div>
        {row.externalId && row.externalId !== row.name && (
          <div className="font-mono text-xs break-all text-muted-foreground">{row.externalId}</div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <TypeBadge type={row.leadType} />
        <span className="wrap-break-word">{row.stage}</span>
      </div>
      <p className="text-xs wrap-break-word text-muted-foreground">
        Archived {formatDate(row.archivedAt)}
        {row.archivedBy && ` by ${row.archivedBy}`}
        {row.archiveReason && ` · ${row.archiveReason}`}
      </p>
      <div className="flex flex-wrap gap-2">
        <RestoreButton row={row} onRestored={onRemoved} />
        <DeleteButton row={row} onDeleted={onRemoved} />
      </div>
    </div>
  )
}

const makeColumns = (onRestored: (ids: string[]) => void): ColumnDef<ArchivedRow, unknown>[] => [
  {
    accessorKey: "name",
    header: "Record",
    cell: ({ row }) => (
      <div className="max-w-64 min-w-40 break-words whitespace-normal">
        <div className="font-medium">{row.original.name}</div>
        {row.original.externalId && row.original.externalId !== row.original.name && <div className="font-mono text-xs text-muted-foreground">{row.original.externalId}</div>}
      </div>
    ),
    meta: { label: "Record" },
  },
  { accessorKey: "leadType", header: "Type", cell: ({ row }) => <TypeBadge type={row.original.leadType} />, meta: { label: "Type" } },
  { accessorKey: "stage", header: "Stage", meta: { label: "Stage" } },
  {
    accessorKey: "archivedAt",
    header: "Archived",
    cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.archivedAt)}</span>,
    meta: { label: "Archived" },
  },
  { accessorKey: "archivedBy", header: "By", cell: ({ row }) => row.original.archivedBy ?? "—", meta: { label: "By" } },
  {
    accessorKey: "archiveReason",
    header: "Reason",
    cell: ({ row }) => <span className="block max-w-72 min-w-32 break-words whitespace-normal">{row.original.archiveReason ?? "—"}</span>,
    meta: { label: "Reason" },
  },
  {
    id: "restore",
    header: "",
    cell: ({ row }) => (
      <div className="flex flex-col items-stretch gap-2 lg:flex-row lg:justify-end">
        <RestoreButton row={row.original} onRestored={onRestored} />
        <DeleteButton row={row.original} onDeleted={onRestored} />
      </div>
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { label: "Actions", pinned: true },
  },
]

export function ArchivedTable({
  data,
  onRemoved,
  onFilteredCount,
  serverPaged = false,
}: {
  data: ArchivedRow[]
  onRemoved?: (ids: string[]) => void
  onFilteredCount?: (count: number) => void
  /** There are more pages on the server: its pager gives the count, and this page is shown whole. */
  serverPaged?: boolean
}) {
  const router = useRouter()
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  // Keep the optimistic hide until fresh rows confirm it (the id is gone); a stale refresh
  // payload must not resurrect the row (TEST17). Poll refresh while unconfirmed.
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    const keep = unconfirmedHides(hiddenIds, data)
    if (keep !== hiddenIds) setHiddenIds(keep)
  }
  useRefreshUntilConfirmed(router, hiddenIds.size > 0)
  const remove = (ids: string[]) => {
    setHiddenIds((h) => new Set([...h, ...ids]))
    onRemoved?.(ids)
  }
  return (
    <DataTable
      columns={makeColumns(remove)}
      mobileRow={(row) => <ArchivedCard row={row} onRemoved={remove} />}
      data={data.filter((r) => !hiddenIds.has(r.id))}
      onFilteredCount={onFilteredCount}
      searchPlaceholder="Search archived records…"
      {...(serverPaged ? { pageSize: Math.max(data.length, 1), showCount: false } : {})}
      initialSorting={[{ id: "archivedAt", desc: true }]}
    />
  )
}
