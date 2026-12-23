"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import type { ColumnDef } from "@tanstack/react-table"
import { PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import {
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
} from "@ui-sdk/react/dialog"
import { toast } from "sonner"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { z } from "zod"
import { BarsChart, IncomeVsTargetChart } from "@/components/charts"
import { DataTable, SortHeader } from "@/components/data-table"
import { StatusBadge, type StatusTone } from "@/components/status-badge"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PortalContainerContext } from "@/components/ui/portal-container"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { parseMoney } from "@/lib/money-input"
import { DayInput } from "@/components/form/day-input"
import { formatDate, formatMonth, today } from "@/lib/dates"
import { paidPartsAfterSave } from "@/lib/income-live"
import { withSaveTimeout } from "@/lib/save-timeout"
import { ACTION_TIMEOUT_MS, answerOf } from "@/lib/use-action"
import { INCOME_STATUS_LABEL, INCOME_TYPE_LABEL, type IncomeStatus, type IncomeType } from "@/lib/domain"
import { formatMoney, formatPct } from "@/lib/format"
import { useSubmissionKey } from "@/components/form/submission-key"
import { deleteIncomeRecord, deleteTarget, saveIncomeRecord, saveTarget } from "./actions"
import { withPayment } from "@/lib/income-live"
import { SAVED_ROW_MS, useIncomeLive } from "./income-live"
import { useTargetLive } from "./target-live"
import {
  DateField,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  ValidatedForm,
  MONEY_TYPING,
  moneyNumber,
} from "@/components/form/form-kit"

export type IncomeRow = {
  id: string
  externalId: string
  incomeDate: string
  type: string
  status: string
  amount: number
  currency: string
  invoiceDate: string | null
  paid: number
  /** Payments dated in the period / up to the date outstanding is counted at: the row's own part of the figures above the list. */
  collected: number
  paidToDate: number
  lastPayment: string | null
  related: string | null
  consultantId?: string | null
  consultant?: string | null
  notes?: string | null
}
export type TargetRow = {
  id: string
  periodType: string
  periodStart: string
  incomeType: string
  currency: string
  amount: number
  notes: string | null
}

function CurrencyPicker({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  if (options.length < 2) return null
  return (
    <Select value={value} onValueChange={(v) => onChange(v as string)}>
      <SelectTrigger size="sm" className="w-24 rounded-full" aria-label="Currency">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((c) => (
          <SelectItem key={c} value={c}>
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function IncomeCharts({
  monthly,
  weekly,
  currencies,
  base,
}: {
  monthly: Record<string, string | number>[]
  weekly: Record<string, string | number>[]
  currencies: string[]
  base: string
}) {
  const [cur, setCur] = useState(currencies.includes(base) ? base : currencies[0])
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <IncomeVsTargetChart
        title="Recruitment and HR income versus target"
        description={`Monthly recruitment and HR services income collected against target (${cur}). Hatched = remaining to target.`}
        action={<CurrencyPicker value={cur} options={currencies} onChange={setCur} />}
        data={monthly}
        currency={cur}
      />
      <BarsChart
        title="Weekly recruitment and HR collections"
        description={`Payments received on recruitment and HR services income per week (${cur}), last 26 weeks of the period`}
        data={weekly}
        currency={cur}
        series={[{ key: `collected_${cur}`, label: "Collected", color: 1 }]}
      />
    </div>
  )
}

const incomeColumns: ColumnDef<IncomeRow, unknown>[] = [
  {
    accessorKey: "externalId",
    header: "ID",
    cell: ({ row }) => <span className="font-mono text-xs">{row.original.externalId}</span>,
    meta: { label: "ID" },
  },
  {
    accessorKey: "incomeDate",
    header: ({ column }) => <SortHeader column={column} title="Date" />,
    cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.incomeDate)}</span>,
    meta: { label: "Date" },
  },
  {
    accessorKey: "type",
    header: "Income type",
    cell: ({ row }) => INCOME_TYPE_LABEL[row.original.type as IncomeType] ?? row.original.type,
    meta: { label: "Income type" },
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => (
      <StatusBadge tone={STATUS_TONE[row.original.status] ?? "neutral"}>
        {INCOME_STATUS_LABEL[row.original.status as IncomeStatus] ?? row.original.status}
      </StatusBadge>
    ),
    meta: { label: "Status" },
  },
  {
    accessorKey: "amount",
    header: ({ column }) => (
      <div className="flex justify-end">
        <SortHeader column={column} title="Amount" className="-mr-2.5 ml-0" />
      </div>
    ),
    cell: ({ row }) => <div className="text-right">{formatMoney(row.original.amount, row.original.currency)}</div>,
    meta: { label: "Amount" },
  },
  {
    accessorKey: "paid",
    header: () => <div className="text-right">Collected</div>,
    cell: ({ row }) => <div className="text-right font-semibold">{formatMoney(row.original.paid, row.original.currency)}</div>,
    meta: { label: "Collected" },
  },
  {
    accessorKey: "lastPayment",
    header: "Last payment",
    cell: ({ row }) => formatDate(row.original.lastPayment),
    meta: { label: "Last payment" },
  },
  {
    accessorKey: "invoiceDate",
    header: "Invoice date",
    cell: ({ row }) => formatDate(row.original.invoiceDate),
    meta: { label: "Invoice date" },
  },
  { accessorKey: "related", header: "Related lead", cell: ({ row }) => row.original.related ?? "—", meta: { label: "Related lead" } },
  { accessorKey: "consultant", header: "Consultant", cell: ({ row }) => row.original.consultant ?? "—", meta: { label: "Consultant" } },
]

/** Paid → success · partly paid / invoiced → warning (money still due) · cancelled → destructive · proposed / expected → neutral. */
const STATUS_TONE: Record<string, StatusTone> = {
  paid: "success",
  partly_paid: "warning",
  invoiced: "warning",
  cancelled: "destructive",
  proposed: "neutral",
  expected: "neutral",
}

/**
 * KPI headers/totals are server-rendered in the same payload as the table rows, but a single
 * router.refresh() after a save/delete can serve the pre-edit payload (slow pool / router
 * cache), leaving the KPI stale while the row already shows its new values. While the server
 * data has not yet confirmed the optimistic change, refresh again every few seconds (bounded
 * by SAVED_ROW_MS) until it does — the KPI then updates with the confirming payload.
 */

const sameIncomeRow = (a: IncomeRow, b: IncomeRow) =>
  a.externalId === b.externalId &&
  a.incomeDate === b.incomeDate &&
  a.type === b.type &&
  a.status === b.status &&
  a.amount === b.amount &&
  a.currency === b.currency &&
  (a.invoiceDate ?? "") === (b.invoiceDate ?? "") &&
  (a.consultantId ?? "") === (b.consultantId ?? "") &&
  (a.notes ?? "") === (b.notes ?? "")

export function IncomeTable({
  data,
  canManage = false,
  canDelete = false,
  currencies = ["INR"],
  consultants = [],
  allowedTypes,
}: {
  data: IncomeRow[]
  canManage?: boolean
  /** Administrators only (records:archive): deleting is permanent, there is no archived state for income. */
  canDelete?: boolean
  currencies?: string[]
  consultants?: { id: string; name: string }[]
  allowedTypes?: readonly IncomeType[]
}) {
  const router = useRouter()
  const typeOptions = (["candidate", "employer", "hr_service"] as const).filter((t) => !allowedTypes || allowedTypes.includes(t))
  const live = useIncomeLive()
  const [record, setRecord] = useState<IncomeRow | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  // A saved record shows its new values at once, from the values just submitted. The page refresh that
  // follows can be slow (or serve the pre-edit payload), which left the old amount/status on screen after
  // a successful edit until a manual reload. The client's copy wins until the refreshed data matches it,
  // and for at most SAVED_ROW_MS, after which the server's row is the truth again (e.g. the edit moved
  // the record out of this period).
  const [savedRows, setSavedRows] = useState<Record<string, IncomeRow>>({})
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const shownData = useMemo(() => {
    const inData = new Set(data.map((r) => r.id))
    const created = Object.values(savedRows).filter((r) => !inData.has(r.id) && !hiddenIds.has(r.id))
    return [...created, ...data.filter((r) => !hiddenIds.has(r.id)).map((r) => savedRows[r.id] ?? r)].map((r) =>
      withPayment(r, live.pending.get(r.id)),
    )
  }, [data, savedRows, hiddenIds, live.pending])
  // Refreshed data that matches a saved row confirms it; drop the client's copy (and any hide) then.
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    if (Object.keys(savedRows).length)
      setSavedRows(
        Object.fromEntries(
          Object.entries(savedRows).filter(([id, row]) => {
            const fresh = data.find((r) => r.id === id)
            return !fresh || !sameIncomeRow(fresh, row)
          }),
        ),
      )
    if (hiddenIds.size && [...hiddenIds].every((id) => !data.some((r) => r.id === id))) setHiddenIds(new Set())
  }
  const unconfirmed =
    Object.entries(savedRows).some(([id, row]) => {
      const fresh = data.find((r) => r.id === id)
      return !fresh || !sameIncomeRow(fresh, row)
    }) || [...hiddenIds].some((id) => data.some((r) => r.id === id))
  useRefreshUntilConfirmed(router, unconfirmed, SAVED_ROW_MS)
  const rememberSaved = (row: IncomeRow) => {
    live.publish(row.id, { row, created: !data.some((r) => r.id === row.id) })
    setSavedRows((prev) => ({ ...prev, [row.id]: row }))
    setTimeout(
      () =>
        setSavedRows((prev) => {
          if (prev[row.id] !== row) return prev
          const next = { ...prev }
          delete next[row.id]
          return next
        }),
      SAVED_ROW_MS,
    )
  }
  // The open dialog element: Base UI popups (select, popover, menu) opened inside it render inside it, above its top layer.
  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null)
  const columns: ColumnDef<IncomeRow, unknown>[] = [
    ...incomeColumns,
    ...(canManage || canDelete
      ? [
          {
            id: "actions",
            header: "",
            enableHiding: false,
            meta: { label: "Actions", pinned: true },
            cell: ({ row }: { row: { original: IncomeRow } }) => (
              <div className="flex justify-end gap-1">
                {canManage && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Edit income ${row.original.externalId}`}
                    onClick={() => setRecord(row.original)}
                  >
                    <PencilIcon />
                  </Button>
                )}
                {canDelete && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="text-destructive"
                    aria-label={`Delete income ${row.original.externalId}`}
                    aria-busy={deleting === row.original.id}
                    disabled={deleting === row.original.id}
                    onClick={async () => {
                      const ok = await confirmDialog({
                        title: `Delete income record ${row.original.externalId}?`,
                        description: `${formatMoney(row.original.amount, row.original.currency)} · ${INCOME_TYPE_LABEL[row.original.type as IncomeType] ?? row.original.type}. The record and its recorded payments are permanently deleted and stop counting in every total and report. This cannot be undone; the deletion is kept in the audit log.`,
                        confirmLabel: "Delete record",
                        destructive: true,
                      })
                      if (!ok) return
                      setDeleting(row.original.id)
                      try {
                        const r = await answerOf(() => deleteIncomeRecord(row.original.id))
                        if (r.ok) {
                          toast.success("Income record deleted.", {
                            id: "income-record",
                            description: "It no longer counts in totals or reports.",
                          })
                          // Leave the list and the figures above it at once; the refresh then confirms both.
                          setHiddenIds((prev) => new Set(prev).add(row.original.id))
                          live.publish(row.original.id, { row: null, created: false })
                          router.refresh()
                        } else toast.error(r.error, { id: "income-record" })
                      } catch {
                        toast.error("The income record was not deleted. Check your connection and try again.", { id: "income-record" })
                      } finally {
                        setDeleting(null)
                      }
                    }}
                  >
                    {deleting === row.original.id ? <Spinner /> : <Trash2Icon />}
                  </Button>
                )}
              </div>
            ),
          } as ColumnDef<IncomeRow, unknown>,
        ]
      : []),
  ]
  const close = () => {
    setCreating(false)
    setRecord(null)
  }
  const sendOnce = useSubmissionKey(submit)
  async function submit(form: FormData) {
    // Text is sent exactly as typed (inner spaces kept); the server trims only the ends, once, on save.
    const value = (name: string) => {
      const v = form.get(name)
      return typeof v === "string" ? v : ""
    }
    let res: Awaited<ReturnType<typeof saveIncomeRecord>>
    try {
      res = await saveIncomeRecord({
        id: record?.id,
        submissionKey: value("submissionKey") || undefined,
        externalId: value("externalId"),
        incomeDate: value("incomeDate"),
        incomeType: (value("incomeType") || "candidate") as IncomeType,
        status: (value("status") || "proposed") as IncomeStatus,
        amount: moneyNumber(value("amount")),
        currency: value("currency") || "INR",
        invoiceDate: value("invoiceDate"),
        relatedExternalId: value("relatedExternalId"),
        consultantId: value("consultantId"),
        notes: value("notes"),
      })
    } catch (e) {
      // The form shows the message inline as well (ValidatedForm); the toast makes sure it is never silent.
      toast.error("Income record not saved.", { id: "income-record", description: "Check your connection and try again." })
      throw e
    }
    if (res.ok) {
      toast.success(record ? "Income record updated." : "Income record created.", {
        id: "income-record",
        description: "It is shown in the income list.",
      })
      const savedId = res.data.id ?? record?.id
      if (savedId) {
        const type = (value("incomeType") || "candidate") as IncomeType
        if (allowedTypes && !allowedTypes.includes(type)) {
          // Edited into the other income section: it leaves this list now, not after the refresh.
          setHiddenIds((prev) => new Set(prev).add(savedId))
          live.publish(savedId, { row: null, created: false })
        } else {
          rememberSaved({
            id: savedId,
            externalId: value("externalId").trim(),
            incomeDate: value("incomeDate"),
            type,
            status: (value("status") || "proposed") as IncomeStatus,
            amount: moneyNumber(value("amount")),
            currency: value("currency") || "INR",
            invoiceDate: value("invoiceDate") || null,
            ...(live.basis
              ? paidPartsAfterSave(
                  {
                    status: value("status") || "proposed",
                    amount: moneyNumber(value("amount")),
                    incomeDate: value("incomeDate"),
                    invoiceDate: value("invoiceDate") || null,
                  },
                  record,
                  today(),
                  live.basis,
                )
              : { paid: record?.paid ?? 0, collected: 0, paidToDate: 0 }),
            lastPayment: record?.lastPayment ?? null,
            related: value("relatedExternalId").trim() || null,
            consultantId: value("consultantId") || null,
            consultant: consultants.find((c) => c.id === value("consultantId"))?.name ?? null,
            notes: value("notes").trim() || null,
          })
        }
      }
      close()
      router.refresh()
      return
    }
    toast.error("Income record not saved.", { id: "income-record", description: res.error })
    return { error: res.error, fields: res.fields }
  }
  return (
    <div className="space-y-3">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            Add income record
          </Button>
        </div>
      )}
      <DataTable
        columns={columns}
        data={shownData}
        searchPlaceholder="Search ID, type, status…"
        initialSorting={[{ id: "incomeDate", desc: true }]}
        emptyMessage="No income records in this period."
        facets={[
          { columnId: "status", title: "Status", options: Object.entries(INCOME_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
          {
            columnId: "type",
            title: "Income type",
            options: Object.entries(INCOME_TYPE_LABEL)
              .filter(([v]) => v !== "all" && (!allowedTypes || (allowedTypes as readonly string[]).includes(v)))
              .map(([value, label]) => ({ value, label })),
          },
        ]}
        mobileHidden={["lastPayment", "invoiceDate", "related", "type", "paid"]}
      />
      {canManage && (
        // ui-sdk dialog: the form's ui-sdk selects and date pickers open inside it as nested popups. In the old Base UI
        // dialog a pick in those popups counted as a press outside the dialog, so a changed status could be lost.
        <SdkDialog open={creating || !!record} onOpenChange={(open) => !open && close()}>
          <SdkDialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
          <SdkDialogContent
            ref={setDialogEl}
            className="fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[calc(100dvh-1rem)] w-[min(640px,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none sm:max-h-[min(820px,calc(100dvh-2rem))]"
          >
            <div className="flex items-start gap-3 border-b border-border px-5 pt-4 pb-3 sm:px-6">
              <div className="min-w-0 flex-1">
                <SdkDialogTitle className="truncate text-section-title">
                  {record ? "Edit income record" : "Add income record"}
                </SdkDialogTitle>
                <SdkDialogDescription className="mt-0.5 text-body-sm text-muted-foreground">
                  Received payments are preserved and cannot be edited here.
                </SdkDialogDescription>
              </div>
              <SdkDialogClose
                aria-label="Close"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon aria-hidden className="size-4" />
              </SdkDialogClose>
            </div>
            <PortalContainerContext.Provider value={dialogEl}>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
                <ValidatedForm
                  key={record?.id ?? "new"}
                  action={sendOnce}
                  errorTitle="Income record not saved"
                  className="grid gap-x-4 gap-y-3 sm:grid-cols-2"
                >
                  <TextField
                    name="externalId"
                    label="Record ID"
                    required
                    maxLength={180}
                    defaultValue={record?.externalId ?? ""}
                    className="sm:col-span-2"
                  />
                  <DateField name="incomeDate" label="Income date" required defaultValue={record?.incomeDate ?? ""} />
                  <SelectField
                    name="incomeType"
                    label="Type"
                    options={typeOptions.map((t) => ({ value: t, label: INCOME_TYPE_LABEL[t] }))}
                    defaultValue={record?.type ?? typeOptions[0]}
                  />
                  <SelectField
                    name="status"
                    label="Status"
                    options={Object.entries(INCOME_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
                    defaultValue={record?.status ?? "proposed"}
                  />
                  <TextField
                    name="amount"
                    label="Total amount"
                    inputMode="decimal"
                    allow={MONEY_TYPING}
                    validate={(v) =>
                      moneyNumber(v) > 1e12
                        ? "That amount is too large. Check for an extra digit."
                        : moneyNumber(v) > 0
                          ? null
                          : "Enter an amount above 0."
                    }
                    required
                    defaultValue={String(record?.amount ?? "")}
                  />
                  <SelectField
                    name="currency"
                    label="Currency"
                    options={currencies.map((value) => ({ value, label: value }))}
                    defaultValue={record?.currency ?? currencies[0]}
                  />
                  <DateField name="invoiceDate" label="Invoice date" defaultValue={record?.invoiceDate ?? ""} />
                  <TextField
                    name="relatedExternalId"
                    label="Related candidate/employer ID"
                    maxLength={180}
                    defaultValue={record?.related ?? ""}
                    className="sm:col-span-2"
                  />
                  <SelectField
                    name="consultantId"
                    label="Consultant (HR service income only)"
                    options={[{ value: "", label: "No consultant assigned" }, ...consultants.map((c) => ({ value: c.id, label: c.name }))]}
                    defaultValue={record?.consultantId ?? ""}
                    className="sm:col-span-2"
                  />
                  <TextareaField name="notes" label="Notes" maxLength={4000} defaultValue={record?.notes ?? ""} className="sm:col-span-2" />
                  {/* Stays in view while the form scrolls (short, narrow windows cut it off below the fold). */}
                  <div className="sticky -bottom-4 z-10 -mx-1 flex flex-col-reverse gap-2 border-t border-border bg-card px-1 py-3 sm:col-span-2 sm:flex-row sm:justify-end">
                    <SdkDialogClose render={<Button type="button" variant="outline" size="lg" />}>Cancel</SdkDialogClose>
                    <SubmitButton>{record ? "Save changes" : "Create record"}</SubmitButton>
                  </div>
                </ValidatedForm>
              </div>
            </PortalContainerContext.Provider>
          </SdkDialogContent>
        </SdkDialog>
      )}
    </div>
  )
}

const targetForm = z.object({
  periodType: z.enum(["month", "quarter", "year"]),
  periodStart: z.string().min(1, "Choose the start date."),
  incomeType: z.enum(["candidate", "employer", "hr_service", "all"]),
  currency: z.string().min(3),
  targetAmount: z.string().superRefine((v, ctx) => {
    const money = parseMoney(v)
    const message = !v.trim() || (money.ok && money.amount < 0) ? "Enter a target amount (0 or more)." : money.ok ? null : money.error
    if (message) ctx.addIssue({ code: "custom", message })
  }),
  notes: z.string().optional(),
})
type TargetForm = z.infer<typeof targetForm>

export function TargetsCard({
  data,
  currencies,
  canManage,
  allowedTypes,
  today,
}: {
  data: TargetRow[]
  currencies: string[]
  canManage: boolean
  allowedTypes?: readonly IncomeType[]
  /** Reporting "today" (ISO); targets starting after the current month are marked as upcoming. */
  today?: string
}) {
  const router = useRouter()
  const targetTypes = (["candidate", "employer", "hr_service", "all"] as const).filter(
    (t) => t === "all" || !allowedTypes || allowedTypes.includes(t),
  )
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<TargetRow | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  // Same stale-refresh guard as the income table: a saved/deleted target shows its new state at once and
  // reconciles when the refreshed data matches (at most SAVED_ROW_MS, then the server row wins).
  const [savedTargets, setSavedTargets] = useState<Record<string, TargetRow>>({})
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set())
  const { publish } = useTargetLive()
  const shownTargets = useMemo(() => {
    const inData = new Set(data.map((t) => t.id))
    const created = Object.values(savedTargets).filter((t) => !inData.has(t.id) && !deletedIds.has(t.id))
    return [...created, ...data.filter((t) => !deletedIds.has(t.id)).map((t) => savedTargets[t.id] ?? t)]
  }, [data, savedTargets, deletedIds])
  const [seenTargets, setSeenTargets] = useState(data)
  if (data !== seenTargets) {
    setSeenTargets(data)
    if (Object.keys(savedTargets).length)
      setSavedTargets(
        Object.fromEntries(
          Object.entries(savedTargets).filter(([id, row]) => {
            const fresh = data.find((t) => t.id === id)
            return !fresh || fresh.amount !== row.amount || fresh.periodStart !== row.periodStart || fresh.incomeType !== row.incomeType
          }),
        ),
      )
    if (deletedIds.size && [...deletedIds].every((id) => !data.some((t) => t.id === id))) setDeletedIds(new Set())
  }
  const unconfirmedTarget =
    Object.entries(savedTargets).some(([id, row]) => {
      const fresh = data.find((x) => x.id === id)
      return !fresh || fresh.amount !== row.amount || fresh.periodStart !== row.periodStart || fresh.incomeType !== row.incomeType
    }) || [...deletedIds].some((id) => data.some((x) => x.id === id))
  useRefreshUntilConfirmed(router, unconfirmedTarget, SAVED_ROW_MS)
  const rememberTarget = (row: TargetRow) => {
    setSavedTargets((prev) => ({ ...prev, [row.id]: row }))
    publish(row.id, row)
    setTimeout(
      () =>
        setSavedTargets((prev) => {
          if (prev[row.id] !== row) return prev
          const next = { ...prev }
          delete next[row.id]
          return next
        }),
      SAVED_ROW_MS,
    )
  }
  const blank: TargetForm = {
    periodType: "month",
    periodStart: "",
    incomeType: targetTypes[0] === "all" ? "employer" : targetTypes[0],
    currency: currencies[0] ?? "INR",
    targetAmount: "",
    notes: "",
  }
  const form = useForm<TargetForm>({ resolver: zodResolver(targetForm), defaultValues: blank })
  const openEditor = (row: TargetRow | null) => {
    setEditing(row)
    form.reset(
      row
        ? {
            periodType: (["month", "quarter", "year"] as const).find((p) => p === row.periodType) ?? "month",
            periodStart: row.periodStart,
            incomeType: (["candidate", "employer", "hr_service", "all"] as const).find((t) => t === row.incomeType) ?? blank.incomeType,
            currency: row.currency,
            targetAmount: String(row.amount),
            notes: row.notes ?? "",
          }
        : blank,
    )
    setOpen(true)
  }
  const currentMonth = (today ?? "").slice(0, 7)
  const columns: ColumnDef<TargetRow, unknown>[] = [
    {
      accessorKey: "periodStart",
      header: ({ column }) => <SortHeader column={column} title="Period" />,
      cell: ({ row }) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="whitespace-nowrap">
            {row.original.periodType === "month"
              ? formatMonth(row.original.periodStart)
              : `${row.original.periodType === "quarter" ? "Quarter" : "Financial year"} from ${formatDate(row.original.periodStart)}`}
          </span>
          {currentMonth && row.original.periodStart.slice(0, 7) > currentMonth && <StatusBadge tone="neutral">Upcoming</StatusBadge>}
        </span>
      ),
      meta: { label: "Period" },
    },
    {
      accessorKey: "incomeType",
      header: "Income type",
      cell: ({ row }) => INCOME_TYPE_LABEL[row.original.incomeType as IncomeType | "all"],
      meta: { label: "Income type" },
    },
    {
      accessorKey: "amount",
      header: () => <div className="text-right">Target</div>,
      cell: ({ row }) => <div className="text-right font-semibold">{formatMoney(row.original.amount, row.original.currency)}</div>,
      meta: { label: "Target" },
    },
    {
      accessorKey: "notes",
      header: "Notes",
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.notes ?? ""}</span>,
      meta: { label: "Notes" },
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            enableHiding: false,
            meta: { label: "Actions", pinned: true },
            cell: ({ row }: { row: { original: TargetRow } }) => (
              <div className="flex justify-end gap-1">
                <Button variant="ghost" size="icon-sm" aria-label="Edit target" onClick={() => openEditor(row.original)}>
                  <PencilIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Delete target"
                  disabled={deleting === row.original.id}
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: "Delete this target?",
                      description: `${INCOME_TYPE_LABEL[row.original.incomeType as IncomeType | "all"]} · ${formatMoney(row.original.amount, row.original.currency)}. Reports for this period will show no target until you set a new one.`,
                      confirmLabel: "Delete target",
                      destructive: true,
                    })
                    if (!ok) return
                    setDeleting(row.original.id)
                    try {
                      const r = await answerOf(() => deleteTarget(row.original.id))
                      if (r.ok) {
                        toast.success("Target deleted.", { id: "target", description: "Progress is no longer measured against it." })
                        setDeletedIds((prev) => new Set(prev).add(row.original.id))
                        publish(row.original.id, null)
                        router.refresh()
                      } else toast.error(r.error, { id: "target" })
                    } catch {
                      toast.error("The target was not deleted. Check your connection and try again.", { id: "target" })
                    } finally {
                      setDeleting(null)
                    }
                  }}
                >
                  {deleting === row.original.id ? <Spinner /> : <Trash2Icon />}
                </Button>
              </div>
            ),
          } as ColumnDef<TargetRow, unknown>,
        ]
      : []),
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Targets</CardTitle>
        <CardDescription>
          Basis: achievement is collected income (by payment date) against the target for its own period — expected or invoiced amounts do
          not count. Monthly targets are used for monthly reports; quarter / year targets only where no monthly target exists.
        </CardDescription>
        {canManage && (
          <CardAction>
            <Button size="sm" onClick={() => openEditor(null)}>
              <PlusIcon />
              Set target
            </Button>
            <Dialog
              open={open}
              onOpenChange={(o) => {
                setOpen(o)
                if (!o) setEditing(null)
              }}
            >
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{editing ? "Edit income target" : "Set an income target"}</DialogTitle>
                  <DialogDescription>
                    {editing
                      ? "Change the period, income type, currency, amount or notes of this target."
                      : "Any month, including future ones. An existing target for the same period, income type and currency is replaced."}
                  </DialogDescription>
                </DialogHeader>
                <form
                  id="target-form"
                  noValidate
                  onSubmit={form.handleSubmit(async (v) => {
                    let r: Awaited<ReturnType<typeof saveTarget>>
                    try {
                      r = await withSaveTimeout(
                        saveTarget({
                          ...v,
                          id: editing?.id,
                          targetAmount: moneyNumber(v.targetAmount),
                          notes: v.notes || null,
                        }),
                        ACTION_TIMEOUT_MS,
                      )
                    } catch {
                      // handleSubmit always clears isSubmitting; the error is never silent.
                      form.setError("root", { message: "The target was not saved. Check your connection and try again." })
                      toast.error("Target not saved.", { id: "target", description: "Check your connection and try again." })
                      return
                    }
                    if (!r.ok) {
                      for (const [name, message] of Object.entries(r.fields ?? {}))
                        if (name in blank) form.setError(name as keyof TargetForm, { message })
                      form.setError("root", { message: r.error })
                      toast.error("Target not saved.", { id: "target", description: r.error })
                      return
                    }
                    // Close first: a slow refresh behind must not leave the dialog looking unsaved/open.
                    setOpen(false)
                    toast.success(editing ? "Target updated." : "Target created.", {
                      id: "target",
                      description: "Progress is now measured against it.",
                    })
                    if (r.data.id)
                      rememberTarget({
                        id: r.data.id,
                        periodType: v.periodType,
                        periodStart: r.data.periodStart,
                        incomeType: v.incomeType,
                        currency: v.currency,
                        amount: moneyNumber(v.targetAmount),
                        notes: v.notes || null,
                      })
                    setEditing(null)
                    form.reset(blank)
                    router.refresh()
                  })}
                >
                  {form.formState.errors.root?.message && (
                    <p
                      role="alert"
                      className="mb-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                    >
                      {form.formState.errors.root.message}
                    </p>
                  )}
                  <FieldGroup>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Controller
                        name="periodType"
                        control={form.control}
                        render={({ field }) => (
                          <Field>
                            <FieldLabel>Period</FieldLabel>
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger className="w-full">
                                {/* Label, not the raw value: it read "month"/"quarter" lowercase. */}
                                <SelectValue>
                                  {field.value === "quarter" ? "Quarter (financial year)" : field.value === "year" ? "Financial year" : "Month"}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="month">Month</SelectItem>
                                <SelectItem value="quarter">Quarter (financial year)</SelectItem>
                                <SelectItem value="year">Financial year</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                      />
                      <Controller
                        name="periodStart"
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="ps">Any date in the period</FieldLabel>
                            <DayInput
                              id="ps"
                              value={field.value}
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                              aria-invalid={fieldState.invalid}
                            />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                          </Field>
                        )}
                      />
                      <Controller
                        name="incomeType"
                        control={form.control}
                        render={({ field }) => (
                          <Field>
                            <FieldLabel>Income type</FieldLabel>
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger className="w-full">
                                <SelectValue>{INCOME_TYPE_LABEL[field.value]}</SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {targetTypes.map((t) => (
                                  <SelectItem key={t} value={t}>
                                    {INCOME_TYPE_LABEL[t]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                      />
                      <Controller
                        name="currency"
                        control={form.control}
                        render={({ field }) => (
                          <Field>
                            <FieldLabel>Currency</FieldLabel>
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {currencies.map((c) => (
                                  <SelectItem key={c} value={c}>
                                    {c}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                      />
                    </div>
                    <Controller
                      name="targetAmount"
                      control={form.control}
                      render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                          <FieldLabel htmlFor="amt">Target amount</FieldLabel>
                          <Input id="amt" inputMode="decimal" {...field} aria-invalid={fieldState.invalid} />
                          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                      )}
                    />
                    <Controller
                      name="notes"
                      control={form.control}
                      render={({ field }) => (
                        <Field>
                          <FieldLabel htmlFor="tn">Notes (optional)</FieldLabel>
                          <Textarea id="tn" rows={2} {...field} />
                        </Field>
                      )}
                    />
                  </FieldGroup>
                </form>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={form.formState.isSubmitting}>
                    Cancel
                  </Button>
                  <Button type="submit" form="target-form" disabled={form.formState.isSubmitting}>
                    {form.formState.isSubmitting && <Spinner />}
                    {form.formState.isSubmitting ? "Saving…" : editing ? "Save changes" : "Save target"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <DataTable
          columns={columns}
          data={shownTargets}
          searchPlaceholder={null}
          pageSize={12}
          initialSorting={[{ id: "periodStart", desc: true }]}
          emptyMessage="No targets yet."
        />
      </CardContent>
    </Card>
  )
}

export function pctText(v: number | null) {
  return formatPct(v)
}
