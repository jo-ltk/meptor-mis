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
import { restoreLead } from "../../leads-actions"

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

const makeColumns = (onRestored: (ids: string[]) => void): ColumnDef<ArchivedRow, unknown>[] => [
  {
    accessorKey: "name",
    header: "Record",
    cell: ({ row }) => (
      <div className="min-w-40">
        <div className="font-medium">{row.original.name}</div>
        {row.original.externalId && <div className="font-mono text-xs text-muted-foreground">{row.original.externalId}</div>}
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
    cell: ({ row }) => <span className="break-words">{row.original.archiveReason ?? "—"}</span>,
    meta: { label: "Reason" },
  },
  {
    id: "restore",
    header: "",
    cell: ({ row }) => <RestoreButton row={row.original} onRestored={onRestored} />,
    enableSorting: false,
    meta: { label: "Restore" },
  },
]

export function ArchivedTable({ data, onRemoved }: { data: ArchivedRow[]; onRemoved?: (ids: string[]) => void }) {
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  // Fresh server rows supersede the optimistic hide (a record re-archived later must show again).
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    if (hiddenIds.size) setHiddenIds(new Set())
  }
  return (
    <DataTable
      columns={makeColumns((ids) => {
        setHiddenIds((h) => new Set([...h, ...ids]))
        onRemoved?.(ids)
      })}
      data={data.filter((r) => !hiddenIds.has(r.id))}
      searchPlaceholder="Search archived records…"
      initialSorting={[{ id: "archivedAt", desc: true }]}
    />
  )
}
