"use client"

import type { ColumnDef } from "@tanstack/react-table"
import { DataTable, SortHeader } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"

export type AuditRow = { id: number; at: string; user: string | null; action: string; entity: string | null; details: string }

const columns: ColumnDef<AuditRow, unknown>[] = [
  {
    accessorKey: "at",
    header: ({ column }) => <SortHeader column={column} title="When" />,
    cell: ({ row }) => (
      <span className="whitespace-nowrap">
        {new Date(row.original.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
      </span>
    ),
    meta: { label: "When" },
  },
  {
    accessorKey: "user",
    header: "Who",
    cell: ({ row }) => row.original.user ?? <span className="text-muted-foreground">System</span>,
    meta: { label: "Who" },
  },
  {
    accessorKey: "action",
    header: "Action",
    cell: ({ row }) => (
      <Badge variant="outline" className="font-mono">
        {row.original.action}
      </Badge>
    ),
    meta: { label: "Action" },
  },
  {
    accessorKey: "entity",
    header: "Object",
    cell: ({ row }) => <span className="font-mono text-xs">{row.original.entity ?? "—"}</span>,
    meta: { label: "Object" },
  },
  {
    accessorKey: "details",
    header: "Details",
    cell: ({ row }) => (
      <code className="line-clamp-2 max-w-xl text-xs break-all whitespace-normal text-muted-foreground">{row.original.details}</code>
    ),
    meta: { label: "Details" },
  },
]

export function AuditTable({ data }: { data: AuditRow[] }) {
  return (
    <DataTable
      columns={columns}
      data={data}
      searchPlaceholder="Search action, user, details…"
      pageSize={25}
      initialSorting={[{ id: "at", desc: true }]}
      emptyMessage="Nothing recorded yet"
      facets={[{ columnId: "action", title: "Action" }]}
      mobileHidden={["entity", "details", "user"]}
      mobileRow={(r) => (
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <Badge variant="outline" className="max-w-full font-mono">
              <span className="truncate">{r.action}</span>
            </Badge>
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              {new Date(r.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
            </span>
          </div>
          <p className="text-sm">
            {r.user ?? <span className="text-muted-foreground">System</span>}
            {r.entity && <span className="font-mono text-xs text-muted-foreground"> · {r.entity}</span>}
          </p>
          {r.details && <code className="line-clamp-2 text-xs break-all text-muted-foreground">{r.details}</code>}
        </div>
      )}
      initialHidden={{ details: false }}
    />
  )
}
