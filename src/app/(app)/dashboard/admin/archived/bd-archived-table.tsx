"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { Button } from "@ui-sdk/react/button"
import { toast } from "sonner"
import { DataTable } from "@/components/data-table"
import { confirmDialog } from "@/components/confirm-dialog"
import { formatDate } from "@/lib/dates"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { deleteArchivedBdAction, restoreBdAction } from "../../business-development/actions"
import type { ArchivedBdRow } from "@/lib/business-development/archive"

const KIND_LABEL: Record<ArchivedBdRow["kind"], string> = {
  company: "Company",
  enquiry: "Enquiry",
  quotation: "Quotation",
  workOrder: "Work order",
  invoice: "Invoice",
  payment: "Payment",
}

/** What else comes back with a restore (the same records the archive cascade took, when archived together). */
const RESTORE_NOTE: Record<ArchivedBdRow["kind"], string> = {
  company: "The company returns with its enquiries, quotations, work orders, invoices and payments that were archived with it.",
  enquiry: "The enquiry returns with its quotations, work orders and invoices that were archived with it.",
  quotation: "The quotation returns with its work order and invoices that were archived with it.",
  workOrder: "The work order returns with its invoices that were archived with it.",
  invoice: "The invoice returns to lists, balances and reports.",
  payment: "The payment (and its reversal, if any) returns to lists, balances and reports.",
}

const detailHref = (r: ArchivedBdRow) =>
  ({
    company: `/dashboard/companies/${r.id}`,
    enquiry: `/dashboard/enquiries/${r.id}`,
    quotation: `/dashboard/quotations/${r.id}`,
    workOrder: `/dashboard/work/${r.id}`,
    invoice: `/dashboard/invoices/${r.id}`,
    payment: null,
  })[r.kind]

const BUTTON =
  "inline-flex min-h-9 items-center justify-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"

function RestoreButton({ row, onRemoved }: { row: ArchivedBdRow; onRemoved: (ids: string[]) => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const label = KIND_LABEL[row.kind].toLowerCase()
  return (
    <Button
      type="button"
      className={BUTTON}
      aria-label={`Restore ${label} ${row.title}`}
      aria-busy={busy}
      disabled={busy}
      onClick={async () => {
        const ok = await confirmDialog({
          title: `Restore ${label} ${row.title}?`,
          description: RESTORE_NOTE[row.kind],
          confirmLabel: "Restore record",
        })
        if (!ok) return
        setBusy(true)
        const r = await restoreBdAction({ kind: row.kind, id: row.id })
          .catch(() => ({
            ok: false as const,
            error: "Restoring could not be confirmed. Check your connection, then reload the page and try again.",
          }))
          .finally(() => setBusy(false))
        if (r.ok) {
          onRemoved(r.restoredIds.length ? r.restoredIds : [row.id]) // whole cascade leaves the list + count at once
          toast.success("Record restored.", { id: "bd-record", description: "It is back in its usual list, totals and reports." })
          router.refresh()
        } else toast.error(r.error, { id: "bd-record" })
      }}
    >
      {busy ? "Restoring…" : "Restore"}
    </Button>
  )
}

/** What else is permanently deleted with a record (its archived chain; active descendants block the delete). */
const DELETE_NOTE: Record<ArchivedBdRow["kind"], string> = {
  company:
    "The company and its archived enquiries, quotations, work orders, invoices and payments are deleted for good. This cannot be undone.",
  enquiry: "The enquiry and its archived quotations, work orders and invoices are deleted for good. This cannot be undone.",
  quotation: "The quotation and its archived work order and invoices are deleted for good. This cannot be undone.",
  workOrder: "The work order and its archived invoices are deleted for good. This cannot be undone.",
  invoice: "The invoice is deleted for good. This cannot be undone.",
  payment: "The payment (and its reversal, if any) is deleted for good. This cannot be undone.",
}

function DeleteButton({ row, onRemoved }: { row: ArchivedBdRow; onRemoved: (ids: string[]) => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const label = KIND_LABEL[row.kind].toLowerCase()
  return (
    <Button
      type="button"
      className={`${BUTTON} text-destructive hover:bg-destructive/10`}
      aria-label={`Permanently delete ${label} ${row.title}`}
      aria-busy={busy}
      disabled={busy}
      onClick={async () => {
        const ok = await confirmDialog({
          title: `Permanently delete ${label} ${row.title}?`,
          description: `${DELETE_NOTE[row.kind]} The audit log keeps a record of this deletion.`,
          confirmLabel: "Delete permanently",
          destructive: true,
        })
        if (!ok) return
        setBusy(true)
        const r = await deleteArchivedBdAction({ kind: row.kind, id: row.id })
          .catch(() => ({
            ok: false as const,
            error: "Deleting could not be confirmed. Check your connection, then reload the page and try again.",
          }))
          .finally(() => setBusy(false))
        if (r.ok) {
          onRemoved(r.deletedIds.length ? r.deletedIds : [row.id])
          toast.success("Record permanently deleted.", {
            id: "bd-record",
            description: "It is gone for good; the audit log keeps the deletion record.",
          })
          router.refresh()
        } else toast.error(r.error, { id: "bd-record" })
      }}
    >
      {busy ? "Deleting…" : "Delete"}
    </Button>
  )
}

/** Phones: one card per record, with both actions below the text so neither is cut at the screen edge. */
export function BdArchivedCard({ row, onRemoved }: { row: ArchivedBdRow; onRemoved: (ids: string[]) => void }) {
  const href = detailHref(row)
  return (
    <div className="space-y-2">
      <div className="min-w-0">
        {href ? (
          <Link href={href} className="font-medium wrap-break-word text-primary hover:underline">
            {row.title}
          </Link>
        ) : (
          <div className="font-medium wrap-break-word">{row.title}</div>
        )}
        {row.detail && <div className="text-xs wrap-break-word text-muted-foreground">{row.detail}</div>}
      </div>
      <p className="text-xs wrap-break-word text-muted-foreground">
        {KIND_LABEL[row.kind]} · archived {formatDate(row.archivedAt)}
        {row.archivedBy && ` by ${row.archivedBy}`}
        {row.archiveReason && ` · ${row.archiveReason}`}
      </p>
      <div className="flex flex-wrap gap-2">
        <RestoreButton row={row} onRemoved={onRemoved} />
        <DeleteButton row={row} onRemoved={onRemoved} />
      </div>
    </div>
  )
}

const makeColumns = (onRemoved: (ids: string[]) => void): ColumnDef<ArchivedBdRow, unknown>[] => [
  {
    accessorKey: "title",
    header: "Record",
    cell: ({ row }) => {
      const href = detailHref(row.original)
      return (
        <div className="max-w-64 min-w-40 break-words whitespace-normal">
          {href ? (
            <Link href={href} className="font-medium text-primary hover:underline">
              {row.original.title}
            </Link>
          ) : (
            <div className="font-medium">{row.original.title}</div>
          )}
          {row.original.detail && <div className="text-xs text-muted-foreground">{row.original.detail}</div>}
        </div>
      )
    },
    meta: { label: "Record" },
  },
  {
    id: "kind",
    accessorFn: (r) => KIND_LABEL[r.kind],
    header: "Type",
    meta: { label: "Type" },
  },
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
        <RestoreButton row={row.original} onRemoved={onRemoved} />
        <DeleteButton row={row.original} onRemoved={onRemoved} />
      </div>
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { label: "Restore or delete", pinned: true },
  },
]

/** Archived Business Development records with Restore and admin-only permanent Delete (confirmed, audited). */
export function BdArchivedTable({
  data,
  onRemoved,
  onFilteredCount,
  serverPaged = false,
}: {
  data: ArchivedBdRow[]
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
      mobileRow={(row) => <BdArchivedCard row={row} onRemoved={remove} />}
      data={data.filter((r) => !hiddenIds.has(r.id))}
      onFilteredCount={onFilteredCount}
      searchPlaceholder="Search archived business records…"
      {...(serverPaged ? { pageSize: Math.max(data.length, 1), showCount: false } : {})}
      emptyMessage="No archived business development records."
      initialSorting={[{ id: "archivedAt", desc: true }]}
    />
  )
}
