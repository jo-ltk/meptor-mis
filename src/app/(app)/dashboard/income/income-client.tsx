"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { EmptyState } from "@/components/empty-state"
import { HoverLink as Link } from "@/components/hover-link"
import { ActionMenu, type MenuAction } from "@/components/records/action-menu"
import { FilterButton } from "@/components/records/filter-button"
import { ListSearch, ShowMore } from "@/components/records/list-parts"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { BarsChart, IncomeVsTargetChart } from "@/components/charts"
import { DataTable, SortHeader } from "@/components/data-table"
import { MetricInfo } from "@/components/dashboard/sdk"
import { StatusBadge, type StatusTone } from "@/components/status-badge"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { loadOnOpen } from "@/components/ui/on-reach"
import { Spinner } from "@/components/ui/spinner"
import { formatDate, formatMonth, today } from "@/lib/dates"
import { paidPartsAfterSave } from "@/lib/income-live"
import { answerOf } from "@/lib/use-action"
import { INCOME_STATUS_LABEL, INCOME_TYPE_LABEL, type IncomeStatus, type IncomeType } from "@/lib/domain"
import { formatMoney } from "@/lib/format"
import { moneyNumber } from "@/lib/money-input"
import { cn } from "@/lib/utils"
import { useSubmissionKey } from "@/components/form/submission-key"
import { deleteIncomeRecord, deleteTarget, saveIncomeRecord, saveTarget } from "./actions"
import { withPayment } from "@/lib/income-live"
import { SAVED_ROW_MS, useIncomeLive } from "./income-live"
import { INCOME_PAGE, INCOME_SORTS, listOrder, type BdRow, type IncomeQuery } from "./income-query"
import { useTargetLive } from "./target-live"
import { useRedrawAfterSave } from "@/lib/page-drawn"
import { NAME_TAP } from "@/components/sdk/styles"

/** The forms are only downloaded when somebody goes to open one. */
const loadForms = () => import("./income-forms")
const IncomeForm = loadOnOpen(loadForms, (m) => m.IncomeForm)
const GoalForm = loadOnOpen(loadForms, (m) => m.GoalForm)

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

/** Money received in each month of the period: recruitment and HR records, and Business Development payments, stacked. */
export function MonthlyCollected({
  data,
  currencies,
  base,
  series,
}: {
  data: Record<string, string | number>[]
  currencies: string[]
  base: string
  series: { key: "income" | "bd"; label: string }[]
}) {
  const [cur, setCur] = useState(currencies.includes(base) ? base : currencies[0])
  return (
    <BarsChart
      title="Collected per month"
      description={`Money received by payment date (${cur})`}
      emptyMessage="No money received in this period yet. Press Add money when someone pays."
      action={<CurrencyPicker value={cur} options={currencies} onChange={setCur} />}
      data={data}
      currency={cur}
      stacked
      series={series.map((s) => ({ key: `${s.key}_${cur}`, label: s.label, color: s.key === "bd" ? 2 : 1 }))}
    />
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
  add = false,
  canManage = false,
  canDelete = false,
  currencies = ["INR"],
  consultants = [],
  allowedTypes,
  nextId = "",
  money,
  bd = NO_BD,
  bdTotal = 0,
  bdAny = false,
  bdHref,
  emptyHint,
}: {
  /** The "Add money" button, shown beside "Add income record". */
  money?: React.ReactNode
  /** Business Development payments listed with the income records, and how many there are in all. */
  bd?: BdRow[]
  bdTotal?: number
  bdAny?: boolean
  bdHref?: string
  /** What to do next when the list has nothing yet. */
  emptyHint?: React.ReactNode
  /** The first records of this period, search and filter. */
  data: IncomeRow[]
  /** How many there are in all. */
  total: number
  /** Whether the period has any record at all, whatever the search. */
  any: boolean
  query: IncomeQuery
  /** The next free record ID, filled in for a new record. */
  nextId?: string
  /** Opened from "+ New" (`?add=1`): starts with the empty form. */
  add?: boolean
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
  const [creating, setCreating] = useState(add)
  const [seenAdd, setSeenAdd] = useState(add)
  if (add !== seenAdd) {
    setSeenAdd(add)
    if (add) setCreating(true)
  }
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
  const hasAny = any || bdAny
  const incomeLines = shownData.map((r) => ({
    id: r.id,
    date: r.incomeDate,
    amount: r.amount,
    node: (
      <IncomeItem
        key={r.id}
        row={r}
        busy={deleting === r.id}
        onEdit={canManage ? () => setRecord(r) : undefined}
        onDelete={canDelete ? () => void remove(r) : undefined}
      />
    ),
  }))
  const lines = bd.length
    ? [...incomeLines, ...bd.map((r) => ({ id: r.id, date: r.date, amount: r.amount, node: <BdItem key={r.id} row={r} /> }))].sort(
        listOrder(query.sort),
      )
    : incomeLines
  const close = () => {
    setCreating(false)
    setRecord(null)
    if (!add) return
    // Out of the address, so the same link works again and a reload does not open the form.
    const url = new URL(window.location.href)
    url.searchParams.delete("add")
    router.replace(`${url.pathname}${url.search}`, { scroll: false })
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
        seen: record
          ? {
              externalId: record.externalId,
              incomeDate: record.incomeDate,
              incomeType: record.type,
              status: record.status,
              amount: record.amount,
              currency: record.currency,
              invoiceDate: record.invoiceDate,
              consultantId: record.consultantId ?? null,
              notes: record.notes ?? null,
            }
          : undefined,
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
    <section
      aria-label="Income records"
      className="min-w-0 rounded-2xl border border-border bg-card shadow-card"
      onPointerEnter={() => void loadForms()}
    >
      <div className="flex flex-wrap gap-2 border-b border-border p-4 sm:p-5">
        {hasAny && (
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
        {(money || canManage) && (
          <div className="ms-auto flex flex-wrap items-start justify-end gap-x-4 gap-y-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
            {money && (
              <div className="grid justify-items-center gap-1">
                {money}
                <p className="text-center text-caption text-muted-foreground">Someone paid you</p>
              </div>
            )}
            {canManage && (
              <div className="grid justify-items-center gap-1">
                <Button variant="outline" className="max-sm:h-10 max-sm:w-full" onClick={() => setCreating(true)}>
                  <PlusIcon />
                  Add income record
                </Button>
                <p className="text-center text-caption text-muted-foreground">Someone will pay you</p>
              </div>
            )}
          </div>
        )}
      </div>
      {lines.length ? (
        <>
          <ul aria-label="Income list" className="divide-y divide-border">
            {lines.map((l) => l.node)}
          </ul>
          <ShowMore shown={data.length + bd.length} total={total + bdTotal} step={INCOME_PAGE} />
        </>
      ) : (
        <EmptyState
          bordered={false}
          title={hasAny ? "Nothing matches" : "No money here yet"}
          description={hasAny ? "Try another word or another filter." : emptyHint}
        />
      )}
      {bdHref && (
        <p className="border-t border-border px-4 py-3 text-body-sm text-muted-foreground sm:px-5">
          Business Development payments are added on their invoices.{" "}
          <Link href={bdHref} className="font-medium text-primary underline underline-offset-4">
            Open Business Development payments
          </Link>
        </p>
      )}
      {canManage && (creating || record) && (
        <IncomeForm
          record={record}
          types={typeOptions}
          currencies={currencies}
          consultants={consultants}
          nextId={nextId}
          action={sendOnce}
          onClose={close}
        />
      )}
    </section>
  )
}

const NO_BD: BdRow[] = []
const ROW =
  "relative grid grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-3 gap-y-2 px-4 py-4 text-sm transition-colors hover:bg-accent/40 sm:grid-cols-[minmax(0,1fr)_8rem_minmax(8rem,auto)_2.5rem] sm:items-center sm:px-5"

function BdItem({ row }: { row: BdRow }) {
  return (
    <li className={ROW}>
      <div className="min-w-0 max-sm:col-span-3">
        <Link
          href={`/dashboard/companies/${row.companyId}/balance`}
          className={cn(NAME_TAP, "max-w-full text-base leading-6 font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset")}
        >
          {row.company}
        </Link>
        <p className="text-body-sm text-muted-foreground">
          {["Business Development", formatDate(row.date), row.method, row.reference].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div>
        <StatusBadge tone={row.reversal ? "destructive" : "success"}>{row.reversal ? "Reversal" : "Paid"}</StatusBadge>
      </div>
      <p className="text-right font-medium tabular-nums max-sm:col-span-2">{formatMoney(row.amount, row.currency)}</p>
    </li>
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
    <li className={cn(ROW, busy && "opacity-60")}>
      <div className="min-w-0 max-sm:col-span-3 max-sm:pe-10">
        {onEdit ? (
          <button
            type="button"
            aria-label={`Edit income ${row.externalId}`}
            onClick={onEdit}
            className={cn(NAME_TAP, "max-w-full cursor-pointer text-left text-base leading-6 font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset")}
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
        <p className="font-medium">{formatMoney(row.amount, row.currency)}</p>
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
  const [deleting, setDeleting] = useState<string | null>(null)
  // Same stale-refresh guard as the income table: a saved/deleted target shows its new state at once and
  // reconciles when the refreshed data matches (at most SAVED_ROW_MS, then the server row wins).
  const [savedTargets, setSavedTargets] = useState<Record<string, TargetRow>>({})
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set())
  const { publish, asked, ask } = useTargetLive()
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
    const edited = asked && asked !== "new" ? asked : editing
    const r = await saveTarget({ ...entry, id: edited?.id, periodStart: value("periodStart"), targetAmount: amount })
    if (!r.ok) return { error: r.error, fields: r.fields }
    toast.success(edited ? "Goal updated." : "Goal created.", { id: "target", description: "Progress is now measured against it." })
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
  const editGoal = asked && asked !== "new" ? asked : editing
  const close = () => {
    setOpen(false)
    setEditing(null)
    ask(null)
  }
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
      cell: ({ row }) => <div className="text-right font-medium">{formatMoney(row.original.amount, row.original.currency)}</div>,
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
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
              <PlusIcon />
              Set goal
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {canManage && (open || editGoal || asked) && (
        <GoalForm editing={editGoal} types={targetTypes} currencies={currencies} today={today} action={save} onClose={close} />
      )}
      <CardContent>
        <DataTable
          columns={columns}
          data={shownTargets}
          mobileRow={(row) => (
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium tabular-nums">{formatMoney(row.amount, row.currency)}</p>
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
