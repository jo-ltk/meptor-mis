"use client"

import { HoverLink as Link } from "@/components/hover-link"
import type { ColumnDef } from "@tanstack/react-table"
import { DataTable, SortHeader } from "@/components/data-table"
import { BATCH_STATUS_LABEL, BatchStatusBadge } from "@/components/status-badge"
import { formatDate } from "@/lib/dates"
import { formatInt } from "@/lib/format"
import { DATA_TYPE_LABEL, type DataType } from "@/lib/domain"
import { UndoImportButton } from "../undo-import-button"

export type HistoryRow = {
  id: string
  dataType: string
  filename: string
  status: string
  reportingDate: string
  uploadedAt: string
  uploadedLabel: string
  uploadedBy: string | null
  total: number
  new: number
  updated: number
  duplicates: number
  rejected: number
  canUndo: boolean
}

const columns: ColumnDef<HistoryRow, unknown>[] = [
  {
    accessorKey: "filename",
    header: "File",
    cell: ({ row }) => (
      <div className="min-w-48">
        <Link
          className="rounded-sm font-medium whitespace-normal underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"
          href={`/dashboard/imports/${row.original.id}`}
        >
          {row.original.filename}
        </Link>
        <div className="font-mono text-xs text-muted-foreground">{row.original.id.slice(0, 8)}</div>
      </div>
    ),
    meta: { label: "File" },
  },
  {
    accessorKey: "dataType",
    header: "Module",
    cell: ({ row }) => DATA_TYPE_LABEL[row.original.dataType as DataType] ?? row.original.dataType,
    meta: { label: "Module" },
  },
  {
    accessorKey: "uploadedAt",
    header: ({ column }) => <SortHeader column={column} title="Uploaded" />,
    cell: ({ row }) => <span className="whitespace-nowrap">{row.original.uploadedLabel}</span>,
    meta: { label: "Uploaded" },
  },
  {
    accessorKey: "reportingDate",
    header: ({ column }) => <SortHeader column={column} title="Data as of" />,
    cell: ({ row }) => formatDate(row.original.reportingDate),
    meta: { label: "Data as of" },
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => <BatchStatusBadge status={row.original.status} />,
    meta: { label: "Status" },
  },
  {
    accessorKey: "total",
    header: () => <div className="text-right">Rows</div>,
    cell: ({ row }) => <div className="text-right font-medium">{formatInt(row.original.total)}</div>,
    meta: { label: "Rows" },
  },
  {
    accessorKey: "new",
    header: () => <div className="text-right">New</div>,
    cell: ({ row }) => <div className="text-right">{formatInt(row.original.new)}</div>,
    meta: { label: "New" },
  },
  {
    accessorKey: "updated",
    header: () => <div className="text-right">Updated</div>,
    cell: ({ row }) => <div className="text-right">{formatInt(row.original.updated)}</div>,
    meta: { label: "Updated" },
  },
  {
    accessorKey: "duplicates",
    header: () => <div className="text-right">Duplicates</div>,
    cell: ({ row }) => <div className="text-right">{formatInt(row.original.duplicates)}</div>,
    meta: { label: "Duplicates" },
  },
  {
    accessorKey: "rejected",
    header: () => <div className="text-right">Rejected</div>,
    cell: ({ row }) => <div className="text-right">{formatInt(row.original.rejected)}</div>,
    meta: { label: "Rejected" },
  },
  { accessorKey: "uploadedBy", header: "By", cell: ({ row }) => row.original.uploadedBy ?? "—", meta: { label: "By" } },
  {
    id: "undo",
    header: "",
    cell: ({ row }) => (row.original.canUndo ? <UndoImportButton batchId={row.original.id} /> : null),
    meta: { label: "Undo" },
  },
]

export function HistoryTable({ data }: { data: HistoryRow[] }) {
  return (
    <DataTable
      columns={columns}
      data={data}
      searchPlaceholder="Search file name…"
      emptyMessage="No imports yet"
      initialSorting={[{ id: "uploadedAt", desc: true }]}
      initialHidden={{ updated: false, duplicates: false, uploadedBy: false }}
      facets={[
        { columnId: "status", title: "Status", options: Object.entries(BATCH_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
        { columnId: "dataType", title: "Module", options: Object.entries(DATA_TYPE_LABEL).map(([value, label]) => ({ value, label })) },
      ]}
      mobileHidden={["dataType", "reportingDate", "new", "rejected", "uploadedAt"]}
    />
  )
}
