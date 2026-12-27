"use client"

import type { ColumnDef } from "@tanstack/react-table"
import { DataTable, SortHeader } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import type { AuditDetailLine } from "@/lib/audit-format"

export type AuditRow = {
  id: number
  at: string
  atLabel: string
  user: string | null
  /** Readable action ("Edited an invoice"); the stored code is kept in `actionCode`. */
  action: string
  actionCode: string
  /** Readable record type ("Invoice"). */
  entity: string | null
  /** Record name or number where known, else a short id. */
  record: string | null
  recordId: string | null
  lines: AuditDetailLine[]
}

const VISIBLE_LINES = 3

function lineText(l: AuditDetailLine) {
  return l.kind === "change" ? `${l.label}: ${l.from} → ${l.to}` : `${l.label}: ${l.value}`
}

function Line({ line }: { line: AuditDetailLine }) {
  if (line.kind === "change")
    return (
      <li className="min-w-0 break-words">
        <span className="font-medium">{line.label}:</span> <span className="text-muted-foreground line-through decoration-muted-foreground/50">{line.from}</span>
        <span aria-label="changed to"> → </span>
        <span>{line.to}</span>
      </li>
    )
  return (
    <li className="min-w-0 break-words">
      <span className="font-medium">{line.label}:</span>{" "}
      <span className="text-muted-foreground" title={line.fullId}>
        {line.value}
      </span>
    </li>
  )
}

function Details({ row }: { row: AuditRow }) {
  if (!row.lines.length) return <span className="text-muted-foreground">—</span>
  const head = row.lines.slice(0, VISIBLE_LINES)
  const more = row.lines.slice(VISIBLE_LINES)
  return (
    <div className="min-w-0 max-w-xl text-xs">
      <ul className="grid gap-0.5">
        {head.map((l, i) => (
          <Line key={i} line={l} />
        ))}
      </ul>
      {more.length > 0 && (
        <details className="mt-0.5">
          <summary className="cursor-pointer text-primary select-none">{more.length} more</summary>
          <ul className="mt-0.5 grid gap-0.5">
            {more.map((l, i) => (
              <Line key={i} line={l} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function Record({ row }: { row: AuditRow }) {
  if (!row.entity && !row.record) return <span className="text-muted-foreground">—</span>
  return (
    <div className="min-w-0">
      {row.record && (
        <div className="truncate font-medium" title={row.recordId ? `ID: ${row.recordId}` : undefined}>
          {row.record}
        </div>
      )}
      {row.entity && <div className="text-xs text-muted-foreground">{row.entity}</div>}
      {row.recordId && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">Full ID</summary>
          <code className="break-all select-all">{row.recordId}</code>
        </details>
      )}
    </div>
  )
}

const columns: ColumnDef<AuditRow, unknown>[] = [
  {
    accessorKey: "at",
    header: ({ column }) => <SortHeader column={column} title="When" />,
    cell: ({ row }) => <span className="whitespace-nowrap">{row.original.atLabel}</span>,
    meta: { label: "When" },
  },
  {
    accessorKey: "user",
    header: "Who",
    cell: ({ row }) => <span className="break-all">{row.original.user ?? <span className="text-muted-foreground">System</span>}</span>,
    meta: { label: "Who" },
  },
  {
    accessorKey: "action",
    header: "Action",
    cell: ({ row }) => (
      <Badge variant="outline" className="h-auto max-w-56 border-transparent px-0 whitespace-normal text-left text-sm" title={row.original.actionCode}>
        {row.original.action}
      </Badge>
    ),
    meta: { label: "Action" },
  },
  {
    id: "entity",
    accessorFn: (r) => [r.record, r.entity, r.recordId].filter(Boolean).join(" "),
    header: "Record",
    cell: ({ row }) => <Record row={row.original} />,
    meta: { label: "Record" },
  },
  {
    id: "details",
    accessorFn: (r) => `${r.actionCode} ${r.lines.map(lineText).join(" ")}`,
    header: "Details",
    cell: ({ row }) => <Details row={row.original} />,
    meta: { label: "Details" },
  },
]

export function AuditTable({ data }: { data: AuditRow[] }) {
  return (
    <DataTable
      columns={columns}
      data={data}
      searchPlaceholder="Search action, person, record, details…"
      pageSize={50}
      initialSorting={[{ id: "at", desc: true }]}
      emptyMessage="Nothing recorded yet"
      facets={[{ columnId: "action", title: "Action" }]}
      mobileHidden={["entity", "user"]}
      mobileRow={(r) => (
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <span className="min-w-0 font-medium" title={r.actionCode}>
              {r.action}
            </span>
            <span className="text-xs whitespace-nowrap text-muted-foreground">{r.atLabel}</span>
          </div>
          <p className="min-w-0 text-sm break-words">
            {r.user ?? <span className="text-muted-foreground">System</span>}
            {(r.record || r.entity) && (
              <span className="text-muted-foreground" title={r.recordId ?? undefined}>
                {" · "}
                {[r.entity, r.record].filter(Boolean).join(": ")}
              </span>
            )}
          </p>
          {r.lines.length > 0 && <Details row={r} />}
        </div>
      )}
    />
  )
}
