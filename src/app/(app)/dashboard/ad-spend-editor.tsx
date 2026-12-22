"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { PencilIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatMoney } from "@/lib/format"
import { today } from "@/lib/dates"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { deleteAdSpend, saveAdSpend } from "./ad-spend-actions"

type Row = { id: string; periodStart: string; amount: number; notes: string | null }

const monthLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
const thisMonth = () => today().slice(0, 7) // IST month, not UTC

/** Enter or correct the monthly spend of one ad platform. Entering a month again replaces its amount. */
export function AdSpendEditor({
  platform,
  label,
  currency,
  rows,
}: {
  platform: "google" | "meta"
  label: string
  currency: string
  rows: Row[]
}) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(thisMonth)
  const [amount, setAmount] = useState("")
  const [notes, setNotes] = useState("")
  const [pending, run] = useTransition()
  // The figures beside this button come from the same page data as `rows`: refresh until the last change is in it.
  const router = useRouter()
  const [last, setLast] = useState<{ month: string; amount: number | null } | null>(null)
  const shown = last && (rows.find((r) => r.periodStart.slice(0, 7) === last.month)?.amount ?? null)
  useRefreshUntilConfirmed(router, !!last && shown !== last.amount)

  const edit = (row: Row) => {
    setMonth(row.periodStart.slice(0, 7))
    setAmount(String(row.amount))
    setNotes(row.notes ?? "")
  }

  const save = () =>
    run(async () => {
      if (!/^\d{4}-\d{2}$/.test(month)) return void toast.error("Choose the month.", { id: "ad-spend-validation" })
      if (amount.trim() === "" || Number.isNaN(Number(amount)))
        return void toast.error("Enter the amount spent.", { id: "ad-spend-validation" })
      const r = await saveAdSpend({ platform, periodStart: `${month}-01`, amount: Number(amount), notes })
      if (!r.ok) return void toast.error(r.error)
      toast.dismiss("ad-spend-validation")
      toast.success(`${label} spend for ${monthLabel(`${month}-01`)} saved.`)
      setLast({ month, amount: Math.round(Number(amount) * 100) / 100 })
      setAmount("")
      setNotes("")
      // The action's revalidatePath normally sends this page's fresh content back with its response; see `last`.
    })

  const remove = async (row: Row) => {
    if (
      !(await confirmDialog({
        title: "Delete this spend?",
        description: `${label} spend for ${monthLabel(row.periodStart)} will be removed.`,
        confirmLabel: "Delete",
        destructive: true,
      }))
    )
      return
    run(async () => {
      const r = await deleteAdSpend(row.id)
      if (!r.ok) return void toast.error(r.error)
      toast.dismiss("ad-spend-validation")
      setLast({ month: row.periodStart.slice(0, 7), amount: null })
      if (rows.length === 1) setOpen(false) // nothing left to edit
      toast.success("Spend deleted.", { description: "It no longer counts towards that month." })
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="lg" />}>
        <PencilIcon />
        {rows.length ? "Edit ad spend" : "Enter ad spend"}
      </DialogTrigger>
      <DialogContent className="max-w-[calc(100vw-1rem)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{label} spend</DialogTitle>
          <DialogDescription>
            Enter what you spent on {label} each month, in {currency}. Take the figure from your ads account or invoice.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="spend-month">Month</FieldLabel>
              <Input
                id="spend-month"
                type="month"
                className="min-w-0"
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value)
                  toast.dismiss("ad-spend-validation")
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="spend-amount">Amount spent ({currency})</FieldLabel>
              <Input
                id="spend-amount"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value)
                  toast.dismiss("ad-spend-validation")
                }}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="spend-notes">Note (optional)</FieldLabel>
            <Input
              id="spend-notes"
              value={notes}
              maxLength={500}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="For example: includes GST"
            />
            <FieldDescription>Saving a month that already has spend replaces it.</FieldDescription>
          </Field>
        </FieldGroup>
        {rows.length > 0 && (
          <div className="max-h-64 min-w-0 max-w-full overflow-auto overscroll-contain rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">Spend</TableHead>
                  <TableHead className="w-0">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      {monthLabel(row.periodStart)}
                      {row.notes && <span className="block text-caption text-muted-foreground">{row.notes}</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.amount, currency)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${monthLabel(row.periodStart)}`}
                        onClick={() => edit(row)}
                        disabled={pending}
                      >
                        <PencilIcon />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete ${monthLabel(row.periodStart)}`}
                        onClick={() => remove(row)}
                        disabled={pending}
                      >
                        <Trash2Icon />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            Close
          </Button>
          <Button type="button" onClick={save} disabled={pending}>
            {pending && <Spinner />}
            Save spend
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
