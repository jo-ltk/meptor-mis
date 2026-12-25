"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { Popup } from "@/components/business-development/popup"
import {
  DateField,
  MONEY_TYPING,
  moneyNumber,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  useFormFill,
  useFormValue,
  ValidatedForm,
} from "@/components/form/form-kit"
import type { DropdownSearch } from "@/components/ui/app-dropdown"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MonthInput } from "@/components/form/day-input"
import { formatDate, formatMonth } from "@/lib/dates"
import { formatMoney, formatPct } from "@/lib/format"
import { useConfirmedChanges } from "@/lib/use-confirmed-changes"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { incomeAfterPayment, withPayment, type LiveIncome } from "@/lib/income-live"
import { inRange } from "@/lib/dates"
import { INCOME_TYPE_LABEL, type IncomeType } from "@/lib/domain"
import { answerOf } from "@/lib/use-action"
import { useIncomeLive, WhileIncomePending } from "./income-live"
import { deleteConsultantBudget, findOpenIncome, recordIncomePayment, saveConsultantBudget, saveTargetReasons } from "./actions"
import { applyTargetChanges } from "@/lib/target-changes"
import { useTargetLive } from "./target-live"
import { useRedrawAfterSave } from "@/lib/page-drawn"

// ───────────────────────────── record a payment received
export type OpenIncome = LiveIncome & {
  externalId: string
  type: string
  paid: number
  lastPayment: string | null
  related: string | null
}

/** Money received against an income record. Candidate, employer and HR-service income each keep their own records. */
export function PaymentsCard({
  entries: served,
  more = false,
  types,
  today,
  className,
}: {
  /** The newest records somebody still owes money for. */
  entries: OpenIncome[]
  /** There are others, found by searching. */
  more?: boolean
  types: readonly IncomeType[]
  today: string
  className?: string
}) {
  const live = useIncomeLive()
  const [found, setFound] = useState<OpenIncome[]>([])
  // The amount still due counts payments just recorded here; a record paid in full leaves the list.
  const stillDue = (list: OpenIncome[]) =>
    list.map((e) => withPayment(e, live.pending.get(e.id))).filter((e) => e.amount - e.paid > 0.004)
  const entries = stillDue([...served, ...found.filter((x) => !served.some((e) => e.id === x.id))])
  async function search(text: string) {
    if (!live.basis) return []
    const r = await findOpenIncome({ types: [...types], search: text, basis: live.basis })
    if (!r.ok) throw new Error(r.error)
    setFound((all) => [...all.filter((x) => !r.data.some((e) => e.id === x.id)), ...r.data])
    return stillDue(r.data).map(openOption)
  }
  const router = useRouter()
  const redraw = useRedrawAfterSave()
  const [open, setOpen] = useState(false)
  // Same key for every Save press in this popup, new one after a payment is recorded (see recordIncomePayment).
  const [submissionKey, setSubmissionKey] = useState(() => crypto.randomUUID())
  // The collected figures arrive with `entries`: refresh until this record shows the payment (or has left the open list).
  const [paidEntry, setPaidEntry] = useState<string | null>(null)
  useRefreshUntilConfirmed(router, !!paidEntry && live.pending.has(paidEntry))
  async function submit(form: FormData) {
    const value = (name: string) => String(form.get(name) ?? "")
    const payment = { date: value("paymentDate"), amount: moneyNumber(value("amount")) }
    const picked = entries.find((e) => e.id === value("incomeEntryId"))
    const res = await recordIncomePayment({
      submissionKey,
      incomeEntryId: value("incomeEntryId"),
      paymentDate: payment.date,
      amount: payment.amount,
      reference: value("reference"),
    })
    if (!res.ok) return { error: res.error, fields: "fields" in res ? res.fields : undefined }
    toast.success("Payment recorded.", { description: "The amount still due is updated." })
    redraw()
    if (picked) {
      // The figures and the row take the payment in the same moment, not when the refreshed page arrives.
      if (live.basis) live.publish(picked.id, incomeAfterPayment(picked, payment, live.basis))
      setPaidEntry(picked.id)
      setFound([])
    }
    setSubmissionKey(crypto.randomUUID())
  }
  return (
    <>
      <Button onClick={() => setOpen(true)} className={className}>
        <PlusIcon />
        Add money
      </Button>
      {open && !entries.length && (
        <Popup title="Add money" onClose={() => setOpen(false)}>
          <p className="text-body-sm">
            Nobody owes money here right now. First press <b>Add income record</b> in the list, then come back and add the money you got.
          </p>
        </Popup>
      )}
      {open && !!entries.length && (
        <Popup
          title="Add money"
          description="Money you got for an income record"
          onSaved={() => setOpen(false)}
          onClose={() => setOpen(false)}
        >
          <ValidatedForm action={submit} errorTitle="Payment not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <PaymentFields entries={entries} search={more ? search : undefined} today={today} />
            <SubmitButton className="sm:col-span-2">Save payment</SubmitButton>
          </ValidatedForm>
        </Popup>
      )}
    </>
  )
}

const dueOn = (e: OpenIncome) => Math.max(Math.round((e.amount - e.paid) * 100) / 100, 0)

const openOption = (e: OpenIncome) => ({
  value: e.id,
  label: `${e.externalId} · ${INCOME_TYPE_LABEL[e.type as IncomeType] ?? e.type}${e.related ? ` · ${e.related}` : ""} · ${formatMoney(e.amount - e.paid, e.currency)} due`,
})

function PaymentFields({ entries, search, today }: { entries: OpenIncome[]; search?: DropdownSearch; today: string }) {
  const fill = useFormFill()
  const only = entries.length === 1 ? entries[0] : undefined
  const chosen = useFormValue("incomeEntryId")
  const picked = entries.find((e) => e.id === chosen)
  const due = picked ? dueOn(picked) : 0
  const id = picked?.id
  // Usually the whole amount was paid, so it is filled in.
  useEffect(() => {
    if (id) fill({ amount: due.toFixed(2) })
  }, [id, due, fill])
  return (
    <>
      <SelectField
        name="incomeEntryId"
        label="Which income?"
        required
        placeholder="Choose a record"
        options={entries.map(openOption)}
        search={search}
        defaultValue={only?.id ?? ""}
        className="sm:col-span-2"
      />
      <TextField
        name="amount"
        label={`Amount received${picked ? ` (${picked.currency})` : ""}`}
        required
        inputMode="decimal"
        allow={MONEY_TYPING}
        validate={(v) =>
          moneyNumber(v) > 0
            ? picked && moneyNumber(v) > due
              ? `Only ${formatMoney(due, picked.currency)} is still due.`
              : null
            : "Enter an amount above 0."
        }
        hint={picked ? `Still due: ${formatMoney(due, picked.currency)}` : undefined}
      />
      <DateField name="paymentDate" label="Received on" required max={today} defaultValue={today} />
      <TextField name="reference" label="Reference (receipt, UTR)" maxLength={180} className="sm:col-span-2" />
    </>
  )
}

// ───────────────────────────── target reasons and suggestions
export type TargetProgressRow = {
  id: string
  periodType: string
  periodStart: string
  incomeType: string
  incomeLabel: string
  currency: string
  target: number
  collected: number
  shortfall: number
  achievement: number | null
  reason: string | null
  suggestion: string | null
  closed: boolean
}

export function TargetReasonsCard({ rows: serverRows, canManage }: { rows: TargetProgressRow[]; canManage: boolean }) {
  const { pending } = useTargetLive()
  const router = useRouter()
  const redraw = useRedrawAfterSave()
  const texts = useConfirmedChanges<{ reason: string | null; suggestion: string | null }>(router, (id, saved) => {
    const fresh = serverRows.find((r) => r.id === id)
    return !fresh || (fresh.reason === saved.reason && fresh.suggestion === saved.suggestion)
  })
  const rows = applyTargetChanges(serverRows, pending).map((r) => ({ ...r, ...texts.pending.get(r.id) }))
  const [edit, setEdit] = useState<TargetProgressRow | null>(null)
  async function submit(form: FormData) {
    if (!edit) return
    const reason = String(form.get("reason") ?? ""),
      suggestion = String(form.get("suggestion") ?? "")
    const res = await answerOf(() => saveTargetReasons({ id: edit.id, shortfallReason: reason, improvementSuggestion: suggestion }))
    if (!res.ok) return { error: res.error }
    texts.publish(edit.id, { reason: reason.trim() || null, suggestion: suggestion.trim() || null })
    toast.success("Saved.", { description: "The shortfall reason and suggestion are updated." })
    redraw()
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Did we reach the goal?</CardTitle>
        <CardDescription>
          For each goal: the money got in its own period, why it was not reached and what could help. Your team writes both notes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead>
                <TableHead>Income type</TableHead>
                <TableHead className="text-right">Goal</TableHead>
                <TableHead className="text-right">Got</TableHead>
                <TableHead className="text-right">Reached</TableHead>
                <TableHead>Why not reached</TableHead>
                <TableHead>What could help</TableHead>
                {canManage && <TableHead className="w-10" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">
                    {r.periodType === "month" ? formatMonth(r.periodStart) : `${r.periodType} from ${formatDate(r.periodStart)}`}
                  </TableCell>
                  <TableCell>{r.incomeLabel}</TableCell>
                  <TableCell className="text-right">{formatMoney(r.target, r.currency)}</TableCell>
                  <TableCell className="text-right">
                    <WhileIncomePending fallback="…">{formatMoney(r.collected, r.currency)}</WhileIncomePending>
                  </TableCell>
                  <TableCell className="text-right font-semibold">
                    <WhileIncomePending fallback="…">{formatPct(r.achievement)}</WhileIncomePending>
                  </TableCell>
                  <TableCell className="max-w-64 whitespace-normal">
                    {r.reason ?? (r.shortfall > 0 && r.closed ? <span className="text-muted-foreground">Not recorded</span> : "—")}
                  </TableCell>
                  <TableCell className="max-w-64 whitespace-normal">{r.suggestion ?? "—"}</TableCell>
                  {canManage && (
                    <TableCell>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Reason and suggestion for ${r.incomeLabel} goal`}
                        onClick={() => setEdit(r)}
                      >
                        <PencilIcon />
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-body-sm text-muted-foreground">No goals for this period.</p>
        )}
      </CardContent>
      {edit && (
        <Popup
          title="Reason and suggestion"
          description={`${edit.incomeLabel} · ${edit.periodType === "month" ? formatMonth(edit.periodStart) : formatDate(edit.periodStart)} · ${formatPct(edit.achievement)} achieved`}
          onSaved={() => setEdit(null)}
          onClose={() => setEdit(null)}
        >
          <ValidatedForm action={submit} errorTitle="Not saved" className="grid gap-4">
            <TextareaField name="reason" label="Why was the goal not reached?" rows={3} maxLength={2000} defaultValue={edit.reason ?? ""} />
            <TextareaField name="suggestion" label="What could help?" rows={3} maxLength={2000} defaultValue={edit.suggestion ?? ""} />
            <SubmitButton>Save</SubmitButton>
          </ValidatedForm>
        </Popup>
      )}
    </Card>
  )
}

// ───────────────────────────── consultants
export type ConsultantOption = { id: string; name: string }
export type ConsultantBudgetRow = {
  id: string
  consultantId: string
  consultant: string
  periodStart: string
  currency: string
  budget: number | null
  feedback: string | null
  suggestions: string | null
}
export type ConsultantSummaryRow = {
  consultantId: string
  consultant: string
  currency: string
  collected: number
  budget: number | null
  budgetUsedPct: number | null
}

const budgetKey = (b: { consultantId: string; periodStart: string; currency: string }) => `${b.consultantId}|${b.periodStart}|${b.currency}`

/** Entries saved (or deleted: null) on this screen over the server's own; a new month joins the list only when the period shows it. */
export function withBudgetChanges(
  budgets: ConsultantBudgetRow[],
  changes: ReadonlyMap<string, ConsultantBudgetRow | null>,
  range: { from: string; to: string } | null,
) {
  const known = new Set(budgets.map(budgetKey))
  const added = [...changes].flatMap(([key, b]) => (b && !known.has(key) && range && inRange(b.periodStart, range) ? [b] : []))
  return [
    ...added,
    ...budgets.flatMap((b) => {
      const change = changes.get(budgetKey(b))
      return change === undefined ? [b] : change ? [{ ...change, id: b.id }] : []
    }),
  ]
}

export function ConsultantsCard({
  summary,
  budgets: serverBudgets,
  consultants,
  currencies,
  defaultMonth,
  canManage,
}: {
  summary: ConsultantSummaryRow[]
  budgets: ConsultantBudgetRow[]
  consultants: ConsultantOption[]
  currencies: string[]
  defaultMonth: string
  canManage: boolean
}) {
  const router = useRouter()
  const redraw = useRedrawAfterSave()
  const range = useIncomeLive().basis?.range ?? null
  const saved = useConfirmedChanges<ConsultantBudgetRow | null>(router, (key, change) => {
    const fresh = serverBudgets.find((b) => budgetKey(b) === key)
    if (!change) return !fresh
    if (!fresh) return !range || !inRange(change.periodStart, range)
    return fresh.budget === change.budget && fresh.feedback === change.feedback && fresh.suggestions === change.suggestions
  })
  const budgets = withBudgetChanges(serverBudgets, saved.pending, range)
  /** A budget of this consultant was just changed: the summary's own total is the server's and follows with the refresh. */
  const budgetChanging = (r: ConsultantSummaryRow) =>
    [...saved.pending.keys()].some((key) => key.startsWith(`${r.consultantId}|`) && key.endsWith(`|${r.currency}`))
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState<ConsultantBudgetRow | null>(null)
  const close = () => {
    setOpen(false)
    setEdit(null)
  }
  async function submit(form: FormData) {
    const typed = (name: string) => String(form.get(name) ?? "").trim() || null
    const budget = typed("budgetAmount")
    const row: ConsultantBudgetRow = {
      id: "",
      consultantId: typed("consultantId") ?? "",
      consultant: consultants.find((c) => c.id === typed("consultantId"))?.name ?? "",
      periodStart: `${typed("month")}-01`,
      currency: typed("currency") ?? currencies[0],
      budget: budget === null ? null : moneyNumber(budget),
      feedback: typed("feedback"),
      suggestions: typed("suggestions"),
    }
    const res = await answerOf(() =>
      saveConsultantBudget({
        consultantId: row.consultantId,
        periodStart: row.periodStart,
        currency: row.currency,
        budgetAmount: row.budget === null ? "" : String(row.budget),
        feedback: row.feedback ?? "",
        improvementSuggestions: row.suggestions ?? "",
      }),
    )
    if (!res.ok) return { error: res.error, fields: "fields" in res ? res.fields : undefined }
    saved.publish(budgetKey(row), { ...row, id: budgetKey(row) })
    toast.success("Consultant details saved.", { description: "The budget, feedback and suggestions for that month are updated." })
    redraw()
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>HR service consultants: budget, income and feedback</CardTitle>
        <CardDescription>
          Income is what was collected in the period on HR-service income assigned to the consultant. The budget estimate for the consultant
          is entered by hand and is never calculated; an empty budget means none was set.
        </CardDescription>
        {canManage && (
          <CardAction>
            <Button size="sm" onClick={() => setOpen(true)}>
              <PlusIcon />
              Add budget / feedback
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        {summary.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Consultant</TableHead>
                <TableHead className="text-right">Income collected</TableHead>
                <TableHead className="text-right">Budget</TableHead>
                <TableHead className="text-right">Income vs budget</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.map((r) => (
                <TableRow key={`${r.consultantId}-${r.currency}`}>
                  <TableCell className="font-medium">{r.consultant}</TableCell>
                  <TableCell className="text-right">{formatMoney(r.collected, r.currency)}</TableCell>
                  <TableCell className="text-right">
                    {budgetChanging(r) ? (
                      "…"
                    ) : r.budget === null ? (
                      <span className="text-muted-foreground">Not set</span>
                    ) : (
                      formatMoney(r.budget, r.currency)
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {budgetChanging(r) ? "…" : r.budgetUsedPct === null ? "—" : formatPct(r.budgetUsedPct)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-body-sm text-muted-foreground">No consultant budget, feedback or assigned income in this period.</p>
        )}
        {budgets.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-label font-semibold">Feedback and suggestions</h3>
            <ul className="space-y-3">
              {budgets.map((b) => (
                <li key={b.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">
                      {b.consultant} · {formatMonth(b.periodStart)} ·{" "}
                      {b.budget === null ? "no budget set" : `budget ${formatMoney(b.budget, b.currency)}`}
                    </span>
                    {canManage && (
                      <span className="flex gap-1">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Edit ${b.consultant} ${formatMonth(b.periodStart)}`}
                          onClick={() => setEdit(b)}
                        >
                          <PencilIcon />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          // A new entry's own id arrives with the refresh.
                          disabled={b.id === budgetKey(b)}
                          aria-label={`Delete ${b.consultant} ${formatMonth(b.periodStart)}`}
                          onClick={async () => {
                            const ok = await confirmDialog({
                              title: "Delete this entry?",
                              description: `${b.consultant} · ${formatMonth(b.periodStart)} · ${b.currency}. The budget, feedback and suggestions for this month are removed.`,
                              confirmLabel: "Delete",
                              destructive: true,
                            })
                            if (!ok) return
                            const r = await answerOf(() => deleteConsultantBudget(b.id))
                            if (r.ok) {
                              saved.publish(budgetKey(b), null)
                              toast.success("Entry deleted.", {
                                description: "Its budget, feedback and suggestions for that month are removed.",
                              })
                              redraw()
                            } else toast.error(r.error)
                          }}
                        >
                          <Trash2Icon />
                        </Button>
                      </span>
                    )}
                  </div>
                  {b.feedback && (
                    <p className="mt-2">
                      <span className="text-muted-foreground">Feedback: </span>
                      {b.feedback}
                    </p>
                  )}
                  {b.suggestions && (
                    <p className="mt-1">
                      <span className="text-muted-foreground">Suggestions: </span>
                      {b.suggestions}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      {canManage && (open || edit) && (
        <Popup
          title={edit ? "Edit consultant entry" : "Consultant budget and feedback"}
          description="One entry per consultant, month and currency. Saving again replaces it"
          onSaved={close}
          onClose={close}
        >
          <ValidatedForm key={edit?.id ?? "new"} action={submit} errorTitle="Not saved" className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <SelectField
              name="consultantId"
              label="Consultant"
              required
              placeholder="Choose a user"
              defaultValue={edit?.consultantId ?? ""}
              options={consultants.map((c) => ({ value: c.id, label: c.name }))}
              className="sm:col-span-2"
            />
            <label className="grid content-start gap-1.5 text-label">
              Month
              <MonthInput name="month" required defaultValue={edit?.periodStart.slice(0, 7) ?? defaultMonth} />
            </label>
            <SelectField
              name="currency"
              label="Currency"
              defaultValue={edit?.currency ?? currencies[0]}
              options={currencies.map((c) => ({ value: c, label: c }))}
            />
            <TextField
              name="budgetAmount"
              label="Budget estimate (optional)"
              inputMode="decimal"
              allow={MONEY_TYPING}
              validate={(v) => (!v || moneyNumber(v) >= 0 ? null : "Enter 0 or more.")}
              defaultValue={edit?.budget === null || edit?.budget === undefined ? "" : String(edit.budget)}
              className="sm:col-span-2"
            />
            <TextareaField name="feedback" label="Feedback from the consultant" rows={3} maxLength={4000} defaultValue={edit?.feedback ?? ""} className="sm:col-span-2" />
            <TextareaField name="suggestions" label="Anything to improve?" rows={3} maxLength={4000} defaultValue={edit?.suggestions ?? ""} className="sm:col-span-2" />
            <SubmitButton className="sm:col-span-2">Save</SubmitButton>
          </ValidatedForm>
        </Popup>
      )}
    </Card>
  )
}
