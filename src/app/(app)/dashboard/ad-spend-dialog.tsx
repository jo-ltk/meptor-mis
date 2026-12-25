"use client"

import { useId, useState } from "react"
import { Button } from "@ui-sdk/react/button"
import { Input } from "@ui-sdk/react/input"
import { Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { confirmLargeMoney } from "@/components/form/confirm-large-money"
import { MonthInput } from "@/components/form/day-input"
import { RecordDialog } from "@/components/records/record-dialog"
import { buttonVariants } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { deleteSpend, spendProblem, submitSpend, type SpendEntry } from "@/lib/ads/spend-changes"
import { formatMonth, today } from "@/lib/dates"
import { LARGE_AD_SPEND } from "@/lib/money-input"
import { answerOf } from "@/lib/use-action"
import { deleteAdSpend, saveAdSpend } from "./ad-spend-actions"
import { Buttons, Optional, Problem, useLeave } from "./leads/lead-dialogs"

/** The spend of one month: type the amount and press Enter. */
export function AdSpendDialog({
  platform,
  label,
  currency,
  month: opened,
  known,
  onChanged,
  onClose,
}: {
  platform: "google" | "meta"
  label: string
  currency: string
  /** "2026-12", or "" to choose one here. */
  month: string
  known: ReadonlyMap<string, SpendEntry>
  /** A month was saved, or deleted (null): the figures behind this popup change at once. */
  onChanged: (month: string, entry: { amount: number; notes: string | null } | null) => void
  onClose: () => void
}) {
  const id = useId()
  const [month, setMonth] = useState(opened || today().slice(0, 7)) // IST month, not UTC
  const entry = known.get(month)
  const [amount, setAmount] = useState<string | null>(null)
  const [notes, setNotes] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Own flag, not useTransition: a transition stays pending until the refreshed page has rendered.
  const [pending, setPending] = useState(false)
  const { typed, leave } = useLeave(onClose)
  const form = { month, amount: amount ?? (entry ? String(entry.amount) : ""), notes: notes ?? entry?.notes ?? "" }

  const amountProblem = spendProblem(form.amount)

  async function during(work: () => Promise<unknown>) {
    if (pending) return
    setPending(true)
    setProblem(null)
    await work().finally(() => setPending(false))
  }
  const save = () =>
    submitSpend(form, {
      save: (values) => answerOf(() => saveAdSpend({ platform, ...values })),
      invalid: setProblem,
      confirm: (value) => confirmLargeMoney(entry?.amount === value ? [] : [value], LARGE_AD_SPEND),
      failed: setProblem,
      saved: (saved, values) => {
        onChanged(saved, values)
        toast.success(`${label} spend for ${formatMonth(saved)} saved.`)
      },
      close: onClose,
    })
  async function remove(row: SpendEntry) {
    const sure = await confirmDialog({
      title: "Delete this spend?",
      description: `${label} spend for ${formatMonth(month)} will be removed.`,
      confirmLabel: "Delete",
      destructive: true,
    })
    if (!sure) return
    await during(() =>
      deleteSpend(row, {
        remove: (rowId) => answerOf(() => deleteAdSpend(rowId)),
        failed: setProblem,
        deleted: (gone) => {
          onChanged(gone, null)
          toast.success("Spend deleted.", { description: "It no longer counts towards that month." })
        },
        close: onClose,
      }),
    )
  }

  return (
    <RecordDialog
      open
      size="sm"
      title={opened ? `Spend in ${formatMonth(opened)}` : "Spend in another month"}
      description={`${label}. Copy the amount from your ads account or invoice.`}
      onRequestClose={() => void leave()}
    >
      <form
        className="grid gap-4"
        onInput={typed}
        onSubmit={(e) => {
          e.preventDefault()
          void during(save)
        }}
      >
        {!opened && (
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-month`} className="text-label">
              Month
            </label>
            <MonthInput
              id={`${id}-month`}
              value={month}
              onChange={(next) => {
                setMonth(next)
                setProblem(null)
              }}
            />
          </div>
        )}
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-amount`} className="text-label">
            Amount spent ({currency})
          </label>
          <Input
            id={`${id}-amount`}
            className={controlClass}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            placeholder="e.g. 12,500"
            aria-invalid={!!amountProblem || undefined}
            aria-describedby={amountProblem ? `${id}-amount-problem` : undefined}
            value={form.amount}
            onChange={(e) => {
              setAmount(e.target.value)
              setProblem(null)
            }}
          />
          {amountProblem && (
            <p id={`${id}-amount-problem`} role="alert" className="text-caption text-destructive">
              {amountProblem}
            </p>
          )}
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-note`} className="text-label">
            Note <Optional />
          </label>
          <Input
            id={`${id}-note`}
            className={controlClass}
            maxLength={500}
            placeholder="e.g. includes GST"
            value={form.notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        <Problem text={problem} />
        {/* A month saved a moment ago has no id until the page has been read again. */}
        {entry?.id && (
          <Button
            className={buttonVariants({ variant: "ghost", size: "sm", className: "w-fit text-destructive" })}
            disabled={pending}
            onClick={() => void remove(entry)}
          >
            <Trash2Icon />
            Delete this month
          </Button>
        )}
        <Buttons pending={pending} disabled={!form.amount.trim() || !!amountProblem} onCancel={() => void leave()}>
          Save spend
        </Buttons>
      </form>
    </RecordDialog>
  )
}
