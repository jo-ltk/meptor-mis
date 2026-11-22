"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { toast } from "sonner"
import { DataTable } from "@/components/data-table"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { formatDate } from "@/lib/dates"
import { LEAD_TYPE_LABEL, isLeadType } from "@/lib/domain"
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

function RestoreButton({ row }: { row: ArchivedRow }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" aria-label={`Restore ${row.name}`} />}>Restore</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Restore {row.name}?</AlertDialogTitle>
          <AlertDialogDescription>The record returns to its list and to every report, at its current stage ({row.stage}).</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              const r = await restoreLead({ id: row.id })
              setBusy(false)
              if (r.ok) {
                toast.success("Record restored.")
                router.refresh()
              } else toast.error(r.error)
            }}
          >
            Restore record
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const columns: ColumnDef<ArchivedRow, unknown>[] = [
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
  { accessorKey: "leadType", header: "Type", cell: ({ row }) => <Badge variant="outline">{isLeadType(row.original.leadType) ? LEAD_TYPE_LABEL[row.original.leadType] : row.original.leadType}</Badge>, meta: { label: "Type" } },
  { accessorKey: "stage", header: "Stage", meta: { label: "Stage" } },
  { accessorKey: "archivedAt", header: "Archived", cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.archivedAt?.slice(0, 10))}</span>, meta: { label: "Archived" } },
  { accessorKey: "archivedBy", header: "By", cell: ({ row }) => row.original.archivedBy ?? "—", meta: { label: "By" } },
  { accessorKey: "archiveReason", header: "Reason", cell: ({ row }) => <span className="break-words">{row.original.archiveReason ?? "—"}</span>, meta: { label: "Reason" } },
  { id: "restore", header: "", cell: ({ row }) => <RestoreButton row={row.original} />, enableSorting: false, meta: { label: "Restore" } },
]

export function ArchivedTable({ data }: { data: ArchivedRow[] }) {
  return <DataTable columns={columns} data={data} searchPlaceholder="Search archived records…" initialSorting={[{ id: "archivedAt", desc: true }]} />
}
