"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { toast } from "sonner"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { Popup } from "@/components/business-development/popup"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { EmptyState } from "@/components/empty-state"
import { ActionMenu, type MenuAction } from "@/components/records/action-menu"
import { FilterButton } from "@/components/records/filter-button"
import { FormMore } from "@/components/records/form-more"
import { ListSearch, ShowMore } from "@/components/records/list-parts"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { BarsChart, IncomeVsTargetChart } from "@/components/charts"
import { DataTable, SortHeader } from "@/components/data-table"
import { MetricInfo } from "@/components/dashboard/sdk"
import { StatusBadge, type StatusTone } from "@/components/status-badge"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { formatDate, formatMonth, today } from "@/lib/dates"
import { readIncome } from "@/lib/drop-to-fill/readers"
import { paidPartsAfterSave } from "@/lib/income-live"
import { answerOf } from "@/lib/use-action"
import { INCOME_STATUS_LABEL, INCOME_TYPE_LABEL, type IncomeStatus, type IncomeType } from "@/lib/domain"
import { formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useSubmissionKey } from "@/components/form/submission-key"
import { deleteIncomeRecord, deleteTarget, saveIncomeRecord, saveTarget } from "./actions"
import { withPayment } from "@/lib/income-live"
import { SAVED_ROW_MS, useIncomeLive } from "./income-live"
import { INCOME_PAGE, INCOME_SORTS, type IncomeQuery } from "./income-query"
import { useTargetLive } from "./target-live"
import {
  ChoiceField,
  DateField,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  ValidatedForm,
  MONEY_TYPING,
  moneyNumber,
} from "@/components/form/form-kit"
import { useRedrawAfterSave } from "@/lib/page-drawn"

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
    <AppDropdown aria-label="Currency" value={value} onChange={onChange} options={options.map((c) => ({ value: c, label: c }))} className="w-24" />
  )
}

export type IncomeTab = { value: string; label: string; content: React.ReactNode }

/** The parts of the income page, one at a time. A part stays mounted once hidden, so a save in one still reaches the others. */
export function IncomeTabs({ items }: { items: IncomeTab[] }) {
  return (
    <Tabs defaultValue={items[0].value} className="grid min-w-0 gap-4">
      <TabsList
        aria-label="Parts of this page"
        className="flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]"
      >
        {items.map((x) => (
          <TabsTab
            key={x.value}
            value={x.value}
            className="-mb-px h-11 shrink-0 cursor-pointer border-b-2 border-transparent px-4 text-label whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-selected:border-primary aria-selected:text-foreground"
          >
            {x.label}
          </TabsTab>
        ))}
      </TabsList>
      {items.map((x) => (
        <TabsPanel key={x.value} value={x.value} keepMounted className="grid min-w-0 gap-4 outline-none data-closed:hidden [&[hidden]]:hidden">
          {x.content}
        </TabsPanel>
      ))}
    </Tabs>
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
        title="Money got each month and the goal"
        description={`Recruitment and HR services (${cur}). The striped part is what is left to reach the goal.`}
        action={<CurrencyPicker value={cur} options={currencies} onChange={setCur} />}
        data={monthly}
        currency={cur}
      />
      <BarsChart
        title="Money got each week"
        description={`Recruitment and HR services (${cur}), last 26 weeks of the period`}
        data={weekly}
        currency={cur}
        series={[{ key: `collected_${cur}`, label: "Got", color: 1 }]}
      />
    </div>
  )
}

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
 * redraw() after a save/delete can serve the pre-edit payload (slow pool / router
 * cache), leaving the KPI stale while the row already shows its new values. While the server
 * data has not yet confirmed the optimistic change, refresh again every few seconds (bounded
 * by SAVED_ROW_MS) until it does — the KPI then updates with the confirming payload.
 */

const typeLabel = (type: string) => INCOME_TYPE_LABEL[type as IncomeType] ?? type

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
  total,
  any,
  query,
  canManage = false,
  canDelete = false,
  currencies = ["INR"],
  consultants = [],
  allowedTypes,
  nextId = "",
}: {
  /** The first records of this period, search and filter. */
  data: IncomeRow[]
  /** How many there are in all. */
  total: number
  /** Whether the period has any record at all, whatever the search. */
  any: boolean
  query: IncomeQuery
  /** The next free record ID, filled in for a new record. */
  nextId?: string
  canManage?: boolean
  /** Administrators only (records:archive): deleting is permanent, there is no archived state for income. */
  canDelete?: boolean
  currencies?: string[]
  consultants?: { id: string; name: string }[]
  allowedTypes?: readonly IncomeType[]
}) {
  const router = useRouter()
  const redraw = useRedrawAfterSave()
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
    const created = Object.values(savedRows).filter((r) => !data.some((x) => x.id === r.id) && !hiddenIds.has(r.id))
    return [...created, ...data.filter((r) => !hiddenIds.has(r.id)).map((r) => savedRows[r.id] ?? r)].map((r) =>
      withPayment(r, live.pending.get(r.id)),
    )
  }, [data, savedRows, hiddenIds, live.pending])
  // Refreshed data that matches a saved row confirms it; drop the client's copy (and any hide) then. A record saved outside this list
  // (another page, date or filter) is confirmed by the ones changed last, which are always sent.
  const sent = live.data as readonly IncomeRow[]
  const unsaved = Object.entries(savedRows).filter(([id, row]) => {
    const fresh = sent.find((r) => r.id === id)
    return !fresh || !sameIncomeRow(fresh, row)
  })
  const stillThere = [...hiddenIds].some((id) => sent.some((r) => r.id === id))
  const [seenData, setSeenData] = useState(sent)
  if (sent !== seenData) {
    setSeenData(sent)
    if (unsaved.length !== Object.keys(savedRows).length) setSavedRows(Object.fromEntries(unsaved))
    if (hiddenIds.size && !stillThere) setHiddenIds(new Set())
  }
  const unconfirmed = unsaved.length > 0 || stillThere
  useRefreshUntilConfirmed(router, unconfirmed, SAVED_ROW_MS)
  const rememberSaved = (row: IncomeRow) => {
    live.publish(row.id, { row, created: !sent.some((r) => r.id === row.id) })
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
  async function remove(row: IncomeRow) {
    const ok = await confirmDialog({
      title: `Delete income record ${row.externalId}?`,
      description: `${formatMoney(row.amount, row.currency)} · ${typeLabel(row.type)}. The record and its recorded payments are permanently deleted and stop counting in every total and report. This cannot be undone; the deletion is kept in the audit log.`,
      confirmLabel: "Delete record",
      destructive: true,
    })
    if (!ok) return
    setDeleting(row.id)
    try {
      const r = await answerOf(() => deleteIncomeRecord(row.id))
      if (!r.ok) return void toast.error(r.error, { id: "income-record" })
      toast.success("Income record deleted.", { id: "income-record", description: "It no longer counts in totals or reports." })
      // Leave the list and the figures above it at once; the refresh then confirms both.
      setHiddenIds((prev) => new Set(prev).add(row.id))
      live.publish(row.id, { row: null, created: false })
      redraw()
    } catch {
      toast.error("The income record was not deleted. Check your connection and try again.", { id: "income-record" })
    } finally {
      setDeleting(null)
    }
  }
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
      redraw()
      return
    }
    toast.error("Income record not saved.", { id: "income-record", description: res.error })
    return { error: res.error, fields: res.fields }
  }
  return (
    <section aria-label="Income records" className="min-w-0 rounded-2xl border border-border bg-card shadow-card">
      <div className="flex flex-wrap gap-2 border-b border-border p-4 sm:p-5">
        {any && (
          <>
            <ListSearch
              aria-label="Search income"
              placeholder="Search by ID, name or status…"
              defaultValue={query.search}
              className="max-sm:basis-full"
            />
            <FilterButton
              filters={[
                {
                  name: "Status",
                  param: "status",
                  label: "Filter by status",
                  value: query.status,
                  options: [{ value: "", label: "Any status" }, ...Object.entries(INCOME_STATUS_LABEL).map(([value, label]) => ({ value, label }))],
                },
                ...(typeOptions.length > 1
                  ? [
                      {
                        name: "Income type",
                        param: "type",
                        label: "Filter by income type",
                        value: query.type,
                        options: [{ value: "", label: "Any type" }, ...typeOptions.map((value) => ({ value, label: typeLabel(value) }))],
                      },
                    ]
                  : []),
                { name: "Order", param: "sort", label: "Sort income", value: query.sort, options: INCOME_SORTS },
              ]}
            />
          </>
        )}
        {canManage && (
          <Button variant="outline" size="lg" className="ms-auto" onClick={() => setCreating(true)}>
            <PlusIcon />
            Add income record
          </Button>
        )}
      </div>
      {shownData.length ? (
        <>
          <ul aria-label="Income list" className="divide-y divide-border">
            {shownData.map((r) => (
              <IncomeItem
                key={r.id}
                row={r}
                busy={deleting === r.id}
                onEdit={canManage ? () => setRecord(r) : undefined}
                onDelete={canDelete ? () => void remove(r) : undefined}
              />
            ))}
          </ul>
          <ShowMore shown={data.length} total={total} step={INCOME_PAGE} />
        </>
      ) : (
        <EmptyState
          bordered={false}
          title={any ? "Nothing matches" : "No income in this period"}
          description={any ? "Try another word or another filter." : "Records dated, billed or paid in this period show here."}
        />
      )}
      {canManage && (creating || record) && (
        <Popup
          title={record ? "Edit income record" : "Add income record"}
          description={record ? "Payments already received are kept" : "Money you expect or have invoiced"}
          onSaved={close}
          onClose={close}
        >
          <ValidatedForm
            key={record?.id ?? "new"}
            action={sendOnce}
            errorTitle="Income record not saved"
            className="grid gap-x-4 gap-y-3 sm:grid-cols-2"
          >
            {!record && (
              <FormDropToFill
                compact
                section="income"
                className="sm:col-span-2"
                read={({ text, picture }) => readIncome(text, today(), { picture })}
                replaceable={{ incomeDate: today(), externalId: nextId, currency: currencies[0] }}
                choices={{ currency: currencies.map((c) => ({ value: c, label: c })) }}
              />
            )}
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
            <DateField name="incomeDate" label="Income date" required defaultValue={record?.incomeDate ?? today()} />
            {typeOptions.length > 1 ? (
              <SelectField
                name="incomeType"
                label="Type"
                options={typeOptions.map((t) => ({ value: t, label: INCOME_TYPE_LABEL[t] }))}
                defaultValue={record?.type ?? typeOptions[0]}
              />
            ) : (
              <input type="hidden" name="incomeType" value={record?.type ?? typeOptions[0]} />
            )}
            <SelectField
              name="status"
              label="Status"
              options={Object.entries(INCOME_STATUS_LABEL).map(([value, label]) => ({ value, label }))}
              defaultValue={record?.status ?? "proposed"}
            />
            <FormMore
              title="More details"
              description="Record ID, invoice date, candidate or employer, consultant, notes"
              names={["invoiceDate", "relatedExternalId", "consultantId", "notes"]}
              defaultOpen={!!record || !nextId}
              className="sm:col-span-2"
            >
              <TextField name="externalId" label="Record ID" required maxLength={180} defaultValue={record?.externalId ?? nextId} />
              <SelectField
                name="currency"
                label="Currency"
                options={currencies.map((value) => ({ value, label: value }))}
                defaultValue={record?.currency ?? currencies[0]}
              />
              <DateField name="invoiceDate" label="Invoice date" defaultValue={record?.invoiceDate ?? ""} />
              <TextField name="relatedExternalId" label="Related candidate/employer ID" maxLength={180} defaultValue={record?.related ?? ""} />
              <SelectField
                name="consultantId"
                label="Consultant (HR service income only)"
                options={[{ value: "", label: "No consultant assigned" }, ...consultants.map((c) => ({ value: c.id, label: c.name }))]}
                defaultValue={record?.consultantId ?? ""}
                className="sm:col-span-2"
              />
              <TextareaField name="notes" label="Notes" maxLength={4000} defaultValue={record?.notes ?? ""} className="sm:col-span-2" />
            </FormMore>
            <SubmitButton className="sm:col-span-2">{record ? "Save changes" : "Add income"}</SubmitButton>
          </ValidatedForm>
        </Popup>
      )}
    </section>
  )
}

function IncomeItem({ row, busy, onEdit, onDelete }: { row: IncomeRow; busy: boolean; onEdit?: () => void; onDelete?: () => void }) {
  const name = row.related ?? row.externalId
  const more = [
    row.invoiceDate && `Billed ${formatDate(row.invoiceDate)}`,
    row.lastPayment && `Last paid ${formatDate(row.lastPayment)}`,
    row.consultant,
  ].filter(Boolean)
  return (
    <li
      className={cn(
        "relative grid grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-3 gap-y-2 px-4 py-4 text-sm transition-colors hover:bg-accent/40 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(8rem,auto)_2.5rem] sm:items-center sm:px-5",
        busy && "opacity-60",
      )}
    >
      <div className="min-w-0 max-sm:col-span-3 max-sm:pe-10">
        {onEdit ? (
          <button
            type="button"
            aria-label={`Edit income ${row.externalId}`}
            onClick={onEdit}
            className="max-w-full cursor-pointer text-left text-base leading-6 font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          >
            {name}
          </button>
        ) : (
          <p className="text-base leading-6 font-medium [overflow-wrap:anywhere]">{name}</p>
        )}
        <p className="text-body-sm text-muted-foreground">
          {[row.related && row.externalId, typeLabel(row.type), formatDate(row.incomeDate)].filter(Boolean).join(" · ")}
        </p>
        {more.length > 0 && <p className="text-caption text-muted-foreground">{more.join(" · ")}</p>}
      </div>
      <div>
        <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>{INCOME_STATUS_LABEL[row.status as IncomeStatus] ?? row.status}</StatusBadge>
      </div>
      <div className="text-right tabular-nums max-sm:col-span-2">
        <p className="font-semibold">{formatMoney(row.amount, row.currency)}</p>
        <p className="text-caption text-muted-foreground">Got {formatMoney(row.paid, row.currency)}</p>
      </div>
      <div className="z-10 justify-self-end max-sm:absolute max-sm:top-3 max-sm:right-3 sm:relative">
        <ActionMenu
          label={`Actions for ${row.externalId}`}
          disabled={busy}
          actions={[
            ...(onEdit ? ([["Edit", PencilIcon, onEdit]] satisfies MenuAction[]) : []),
            ...(onDelete ? ([["Delete", Trash2Icon, onDelete]] satisfies MenuAction[]) : []),
          ]}
        />
      </div>
    </li>
  )
}

const PERIODS = [
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter (financial year)" },
  { value: "year", label: "Financial year" },
]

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
  const redraw = useRedrawAfterSave()
  const targetTypes = (["candidate", "employer", "hr_service", "all"] as const).filter(
    (t) => t === "all" || !allowedTypes || allowedTypes.includes(t),
  )
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<TargetRow | null>(null)
  const close = () => {
    setOpen(false)
    setEditing(null)
  }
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
  async function save(form: FormData) {
    const value = (name: string) => String(form.get(name) ?? "")
    const amount = moneyNumber(value("targetAmount"))
    const entry = {
      periodType: value("periodType") as "month" | "quarter" | "year",
      incomeType: value("incomeType") as IncomeType | "all",
      currency: value("currency"),
      notes: value("notes").trim() || null,
    }
    const r = await saveTarget({ ...entry, id: editing?.id, periodStart: value("periodStart"), targetAmount: amount })
    if (!r.ok) return { error: r.error, fields: r.fields }
    toast.success(editing ? "Goal updated." : "Goal created.", { id: "target", description: "Progress is now measured against it." })
    if (r.data.id) rememberTarget({ ...entry, id: r.data.id, periodStart: r.data.periodStart, amount })
    redraw()
  }
  const currentMonth = (today ?? "").slice(0, 7)
  const periodOf = (row: TargetRow) => (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="whitespace-nowrap">
        {row.periodType === "month"
          ? formatMonth(row.periodStart)
          : `${row.periodType === "quarter" ? "Quarter" : "Financial year"} from ${formatDate(row.periodStart)}`}
      </span>
      {currentMonth && row.periodStart.slice(0, 7) > currentMonth && <StatusBadge tone="neutral">Upcoming</StatusBadge>}
    </span>
  )
  const rowButtons = (row: TargetRow) => (
    <div className="flex justify-end gap-1">
      <Button variant="ghost" size="icon-sm" aria-label="Edit goal" onClick={() => setEditing(row)}>
        <PencilIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Delete goal"
        disabled={deleting === row.id}
        onClick={async () => {
          const ok = await confirmDialog({
            title: "Delete this goal?",
            description: `${INCOME_TYPE_LABEL[row.incomeType as IncomeType | "all"]} · ${formatMoney(row.amount, row.currency)}. Reports for this period will show no goal until you set a new one.`,
            confirmLabel: "Delete goal",
            destructive: true,
          })
          if (!ok) return
          setDeleting(row.id)
          try {
            const r = await answerOf(() => deleteTarget(row.id))
            if (r.ok) {
              toast.success("Goal deleted.", { id: "target", description: "Progress is no longer measured against it." })
              setDeletedIds((prev) => new Set(prev).add(row.id))
              publish(row.id, null)
              redraw()
            } else toast.error(r.error, { id: "target" })
          } catch {
            toast.error("The goal was not deleted. Check your connection and try again.", { id: "target" })
          } finally {
            setDeleting(null)
          }
        }}
      >
        {deleting === row.id ? <Spinner /> : <Trash2Icon />}
      </Button>
    </div>
  )
  const columns: ColumnDef<TargetRow, unknown>[] = [
    {
      accessorKey: "periodStart",
      header: ({ column }) => <SortHeader column={column} title="Period" />,
      cell: ({ row }) => periodOf(row.original),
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
      header: () => <div className="text-right">Goal</div>,
      cell: ({ row }) => <div className="text-right font-semibold">{formatMoney(row.original.amount, row.original.currency)}</div>,
      meta: { label: "Goal" },
    },
    {
      accessorKey: "notes",
      header: "Notes",
      // A long note wraps: on one line it pushed the goal itself out of the card, under the row buttons.
      cell: ({ row }) => (
        <span className="block max-w-72 min-w-32 whitespace-normal text-muted-foreground [overflow-wrap:anywhere]">{row.original.notes ?? ""}</span>
      ),
      meta: { label: "Notes" },
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            enableHiding: false,
            meta: { label: "Actions", pinned: true },
            cell: ({ row }: { row: { original: TargetRow } }) => rowButtons(row.original),
          } as ColumnDef<TargetRow, unknown>,
        ]
      : []),
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5">
          Goals
          <MetricInfo label="how goals are counted">
          Basis: achievement is collected income (by payment date) against the target for its own period — expected or invoiced amounts do
          not count. Monthly targets are used for monthly reports; quarter / year targets only where no monthly target exists.
          </MetricInfo>
        </CardTitle>
        <CardDescription>The money you want to get in a month, quarter or year.</CardDescription>
        {canManage && (
          <CardAction>
            <Button size="sm" onClick={() => setOpen(true)}>
              <PlusIcon />
              Set goal
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {(open || editing) && (
        <Popup
          title={editing ? "Edit goal" : "Set a goal"}
          description={editing ? undefined : "A goal that exists for the same period, type and currency is replaced"}
          onSaved={close}
          onClose={close}
        >
          <ValidatedForm key={editing?.id ?? "new"} action={save} errorTitle="Goal not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <TextField
              name="targetAmount"
              label="Goal amount"
              required
              inputMode="decimal"
              allow={MONEY_TYPING}
              validate={(v) => (moneyNumber(v) > 0 ? null : "Enter a goal amount above 0. To remove a goal, delete it.")}
              defaultValue={editing ? String(editing.amount) : ""}
            />
            <SelectField
              name="incomeType"
              label="Income type"
              options={targetTypes.map((t) => ({ value: t, label: INCOME_TYPE_LABEL[t] }))}
              defaultValue={editing?.incomeType ?? targetTypes[0]}
            />
            <ChoiceField name="periodType" label="For a" options={PERIODS} defaultValue={editing?.periodType ?? "month"} className="sm:col-span-2" />
            <DateField name="periodStart" label="Any date in the period" required defaultValue={editing?.periodStart ?? today ?? ""} />
            <SelectField
              name="currency"
              label="Currency"
              options={currencies.map((value) => ({ value, label: value }))}
              defaultValue={editing?.currency ?? currencies[0]}
            />
            <TextareaField name="notes" label="Notes (optional)" rows={2} defaultValue={editing?.notes ?? ""} className="sm:col-span-2" />
            <SubmitButton className="sm:col-span-2">{editing ? "Save changes" : "Save goal"}</SubmitButton>
          </ValidatedForm>
        </Popup>
      )}
      <CardContent>
        <DataTable
          columns={columns}
          data={shownTargets}
          mobileRow={(row) => (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold tabular-nums">{formatMoney(row.amount, row.currency)}</p>
                <div className="text-body-sm">{periodOf(row)}</div>
                <p className="text-caption text-muted-foreground">{INCOME_TYPE_LABEL[row.incomeType as IncomeType | "all"]}</p>
                {row.notes && <p className="mt-1 text-caption text-muted-foreground [overflow-wrap:anywhere]">{row.notes}</p>}
              </div>
              {canManage && <div className="shrink-0">{rowButtons(row)}</div>}
            </div>
          )}
          searchPlaceholder={null}
          pageSize={12}
          initialSorting={[{ id: "periodStart", desc: true }]}
          emptyMessage="No goals yet."
        />
      </CardContent>
    </Card>
  )
}
