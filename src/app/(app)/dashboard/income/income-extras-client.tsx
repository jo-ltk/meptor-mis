"use client"

import { controlClass } from "@/components/ui/control"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { DayInput } from "@/components/form/day-input"
import { formatDate, formatMonth } from "@/lib/dates"
import { formatMoney, formatPct } from "@/lib/format"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { deleteConsultantBudget, recordIncomePayment, saveConsultantBudget, saveTargetReasons } from "./actions"
import { applyTargetChanges } from "@/lib/target-changes"
import { useTargetLive } from "./target-live"

const SELECT = controlClass

// ───────────────────────────── record a payment received
export type OpenIncome = {
  id: string
  externalId: string
  typeLabel: string
  currency: string
  amount: number
  paid: number
  related: string | null
}

/** Money received against an income record. Candidate, employer and HR-service income each keep their own records. */
export function PaymentsCard({ entries, today }: { entries: OpenIncome[]; today: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [entryId, setEntryId] = useState("")
  // Same key for every Save press in this dialog, new one after a payment is recorded (see recordIncomePayment).
  const [submissionKey, setSubmissionKey] = useState(() => crypto.randomUUID())
  const picked = entries.find((e) => e.id === entryId)
  // The collected figures arrive with `entries`: refresh until this record shows the payment (or has left the open list).
  const [paidEntry, setPaidEntry] = useState<{ id: string; before: number } | null>(null)
  useRefreshUntilConfirmed(router, !!paidEntry && entries.some((e) => e.id === paidEntry.id && e.paid === paidEntry.before))
  const due = picked ? Math.max(Math.round((picked.amount - picked.paid) * 100) / 100, 0) : null
  async function submit(form: FormData) {
    if (busy) return
    setBusy(true)
    const res = await recordIncomePayment({
      submissionKey,
      incomeEntryId: entryId,
      paymentDate: String(form.get("paymentDate") ?? ""),
      amount: Number(form.get("amount")),
      reference: String(form.get("reference") ?? ""),
    })
    setBusy(false)
    if (res.ok) {
      toast.success("Payment recorded.", { description: "The amount still due is updated." })
      setOpen(false)
      router.refresh()
      if (picked) setPaidEntry({ id: picked.id, before: picked.paid })
      setEntryId("")
      setSubmissionKey(crypto.randomUUID())
    } else toast.error(res.error)
  }
  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        disabled={!entries.length}
        title={entries.length ? undefined : "No income record has an amount still due"}
      >
        <PlusIcon />
        Record a payment
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record a payment received</DialogTitle>
            <DialogDescription>
              Money actually received, on the date it was received. It is added to the income record&apos;s payment history and counted as
              collected on that date.
            </DialogDescription>
          </DialogHeader>
          <form action={submit} className="grid gap-3">
            <label className="grid gap-1 text-sm">
              Income record
              <select className={SELECT} required value={entryId} onChange={(e) => setEntryId(e.target.value)}>
                <option value="" disabled>
                  Choose a record
                </option>
                {entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.externalId} · {e.typeLabel}
                    {e.related ? ` · ${e.related}` : ""} · {formatMoney(e.amount - e.paid, e.currency)} due
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                Payment date
                <DayInput name="paymentDate" required max={today} defaultValue={today} />
              </label>
              <label className="grid gap-1 text-sm">
                Amount received{picked ? ` (${picked.currency})` : ""}
                <Input name="amount" type="number" min="0.01" step="0.01" required max={due ?? undefined} />
              </label>
            </div>
            {due !== null && (
              <p className="text-xs text-muted-foreground">Still due on this record: {formatMoney(due, picked!.currency)}.</p>
            )}
            <label className="grid gap-1 text-sm">
              Payment reference (receipt, UTR…)
              <Input name="reference" maxLength={180} />
            </label>
            <DialogFooter>
              <Button type="submit" disabled={busy || !entryId}>
                {busy ? <Spinner /> : null}Save payment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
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
  const rows = applyTargetChanges(serverRows, pending)
  const router = useRouter()
  const [edit, setEdit] = useState<TargetProgressRow | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(form: FormData) {
    if (!edit) return
    setBusy(true)
    const res = await saveTargetReasons({
      id: edit.id,
      shortfallReason: String(form.get("reason") ?? ""),
      improvementSuggestion: String(form.get("suggestion") ?? ""),
    })
    setBusy(false)
    if (res.ok) {
      toast.success("Saved.", { description: "The shortfall reason and suggestion are updated." })
      setEdit(null)
      router.refresh()
    } else toast.error(res.error)
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Target achievement: reasons and suggestions</CardTitle>
        <CardDescription>
          For each target, what was collected in its own period, the reason it was not reached and the suggested way past the barrier. Both
          are written by your team; nothing is generated.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead>
                <TableHead>Income type</TableHead>
                <TableHead className="text-right">Target</TableHead>
                <TableHead className="text-right">Collected</TableHead>
                <TableHead className="text-right">Achieved</TableHead>
                <TableHead>Reason for not achieving</TableHead>
                <TableHead>Suggestion</TableHead>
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
                  <TableCell className="text-right">{formatMoney(r.collected, r.currency)}</TableCell>
                  <TableCell className="text-right font-semibold">{formatPct(r.achievement)}</TableCell>
                  <TableCell className="max-w-64 whitespace-normal">
                    {r.reason ?? (r.shortfall > 0 && r.closed ? <span className="text-muted-foreground">Not recorded</span> : "—")}
                  </TableCell>
                  <TableCell className="max-w-64 whitespace-normal">{r.suggestion ?? "—"}</TableCell>
                  {canManage && (
                    <TableCell>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Reason and suggestion for ${r.incomeLabel} target`}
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
          <p className="text-body-sm text-muted-foreground">No targets overlap this period.</p>
        )}
      </CardContent>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reason and suggestion</DialogTitle>
            <DialogDescription>
              {edit
                ? `${edit.incomeLabel} · ${edit.periodType === "month" ? formatMonth(edit.periodStart) : formatDate(edit.periodStart)} · ${formatPct(edit.achievement)} achieved`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <form action={submit} className="grid gap-3" key={edit?.id}>
            <label className="grid gap-1 text-sm">
              Reason for not achieving the target
              <Textarea name="reason" rows={3} maxLength={2000} defaultValue={edit?.reason ?? ""} />
            </label>
            <label className="grid gap-1 text-sm">
              Suggestion for facing the barrier
              <Textarea name="suggestion" rows={3} maxLength={2000} defaultValue={edit?.suggestion ?? ""} />
            </label>
            <DialogFooter>
              <Button type="submit" disabled={busy}>
                {busy ? <Spinner /> : null}Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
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

export function ConsultantsCard({
  summary,
  budgets,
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
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState<ConsultantBudgetRow | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(form: FormData) {
    setBusy(true)
    const res = await saveConsultantBudget({
      consultantId: String(form.get("consultantId") ?? ""),
      periodStart: `${String(form.get("month") ?? "")}-01`,
      currency: String(form.get("currency") ?? currencies[0]),
      budgetAmount: String(form.get("budgetAmount") ?? ""),
      feedback: String(form.get("feedback") ?? ""),
      improvementSuggestions: String(form.get("suggestions") ?? ""),
    })
    setBusy(false)
    if (res.ok) {
      toast.success("Consultant details saved.", { description: "The budget, feedback and suggestions for that month are updated." })
      setOpen(false)
      router.refresh()
      setEdit(null)
    } else toast.error(res.error)
  }
  const dialogOpen = open || !!edit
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
                    {r.budget === null ? <span className="text-muted-foreground">Not set</span> : formatMoney(r.budget, r.currency)}
                  </TableCell>
                  <TableCell className="text-right">{r.budgetUsedPct === null ? "—" : formatPct(r.budgetUsedPct)}</TableCell>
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
                          aria-label={`Delete ${b.consultant} ${formatMonth(b.periodStart)}`}
                          onClick={async () => {
                            const ok = await confirmDialog({
                              title: "Delete this entry?",
                              description: `${b.consultant} · ${formatMonth(b.periodStart)} · ${b.currency}. The budget, feedback and suggestions for this month are removed.`,
                              confirmLabel: "Delete",
                              destructive: true,
                            })
                            if (!ok) return
                            const r = await deleteConsultantBudget(b.id)
                            if (r.ok) {
                              toast.success("Entry deleted.", {
                                description: "Its budget, feedback and suggestions for that month are removed.",
                              })
                              router.refresh()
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
      {canManage && (
        <Dialog
          open={dialogOpen}
          onOpenChange={(o) => {
            if (!o) {
              setOpen(false)
              setEdit(null)
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{edit ? "Edit consultant entry" : "Consultant budget and feedback"}</DialogTitle>
              <DialogDescription>
                One entry per consultant, month and currency; saving again for the same month replaces it.
              </DialogDescription>
            </DialogHeader>
            <form action={submit} className="grid max-h-[70vh] gap-3 overflow-y-auto sm:grid-cols-2" key={edit?.id ?? "new"}>
              <label className="grid gap-1 text-sm sm:col-span-2">
                Consultant
                <select className={SELECT} name="consultantId" required defaultValue={edit?.consultantId ?? ""}>
                  <option value="" disabled>
                    Choose a user
                  </option>
                  {consultants.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Month
                <Input name="month" type="month" required defaultValue={edit?.periodStart.slice(0, 7) ?? defaultMonth} />
              </label>
              <label className="grid gap-1 text-sm">
                Currency
                <select className={SELECT} name="currency" defaultValue={edit?.currency ?? currencies[0]}>
                  {currencies.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm sm:col-span-2">
                Budget estimate for the consultant (optional)
                <Input name="budgetAmount" type="number" min="0" step="0.01" defaultValue={edit?.budget ?? ""} />
              </label>
              <label className="grid gap-1 text-sm sm:col-span-2">
                Feedback from the consultant
                <Textarea name="feedback" rows={3} maxLength={4000} defaultValue={edit?.feedback ?? ""} />
              </label>
              <label className="grid gap-1 text-sm sm:col-span-2">
                Anything to improve, suggestions
                <Textarea name="suggestions" rows={3} maxLength={4000} defaultValue={edit?.suggestions ?? ""} />
              </label>
              <DialogFooter className="sm:col-span-2">
                <Button type="submit" disabled={busy}>
                  {busy ? <Spinner /> : null}Save
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  )
}
