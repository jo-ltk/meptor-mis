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
import { restoreBdAction } from "../../business-development/actions"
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

function RestoreButton({ row, onRestored }: { row: ArchivedBdRow; onRestored: (id: string) => void }) {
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
          onRestored(row.id)
          toast.success("Record restored.", { id: "bd-record", description: "It is back in its usual list, totals and reports." })
          router.refresh()
        } else toast.error(r.error, { id: "bd-record" })
      }}
    >
      {busy ? "Restoring…" : "Restore"}
    </Button>
  )
}

const makeColumns = (onRestored: (id: string) => void): ColumnDef<ArchivedBdRow, unknown>[] => [
  {
    accessorKey: "title",
    header: "Record",
    cell: ({ row }) => {
      const href = detailHref(row.original)
      return (
        <div className="min-w-40">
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
    cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.archivedAt.slice(0, 10))}</span>,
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

/** Archived Business Development records (companies, enquiries, quotations, work orders, invoices, payments) with Restore. */
export function BdArchivedTable({ data }: { data: ArchivedBdRow[] }) {
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  // Fresh server rows supersede the optimistic hide (a record re-archived later must show again).
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    if (hiddenIds.size) setHiddenIds(new Set())
  }
  return (
    <DataTable
      columns={makeColumns((id) => setHiddenIds((h) => new Set(h).add(id)))}
      data={data.filter((r) => !hiddenIds.has(r.id))}
      searchPlaceholder="Search archived business records…"
      emptyMessage="No archived business development records."
      initialSorting={[{ id: "archivedAt", desc: true }]}
    />
  )
}
