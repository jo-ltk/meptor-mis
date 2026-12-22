"use client"

import { useState } from "react"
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
import { submitSpend, type SpendEntry } from "@/lib/ads/spend-changes"
import { deleteAdSpend, saveAdSpend } from "./ad-spend-actions"

const monthLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
const thisMonth = () => today().slice(0, 7) // IST month, not UTC

/** Enter or correct the monthly spend of one ad platform. Entering a month again replaces its amount. */
export function AdSpendEditor({
  platform,
  label,
  currency,
  rows,
  onChanged,
}: {
  platform: "google" | "meta"
  label: string
  currency: string
  rows: SpendEntry[]
  /** A month was saved, or deleted (null): the figures beside this button change at once. */
  onChanged: (month: string, entry: { amount: number; notes: string | null } | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(thisMonth)
  const [amount, setAmount] = useState("")
  const [notes, setNotes] = useState("")
  // Own flag, not useTransition: a transition stays pending until the refreshed page has rendered, so "Save spend" kept spinning in an
  // open popup long after the save.
  const [pending, setPending] = useState(false)

  const edit = (row: SpendEntry) => {
    setMonth(row.periodStart.slice(0, 7))
    setAmount(String(row.amount))
    setNotes(row.notes ?? "")
  }
  const changeOpen = (next: boolean) => {
    setOpen(next)
    // Each opening starts empty; what was refused last time is no longer on screen.
    if (!next) {
      toast.dismiss("ad-spend-validation")
      setMonth(thisMonth())
      setAmount("")
      setNotes("")
    }
  }
  const refused = (message: string) => void toast.error(message, { id: "ad-spend-validation" })

  const save = async () => {
    if (pending) return
    setPending(true)
    try {
      await submitSpend(
        { month, amount, notes },
        {
          save: (entry) => saveAdSpend({ platform, ...entry }),
          invalid: refused,
          failed: refused,
          saved: (savedMonth, entry) => {
            onChanged(savedMonth, entry)
            toast.success(`${label} spend for ${monthLabel(`${savedMonth}-01`)} saved.`)
          },
          close: () => changeOpen(false),
        },
      )
    } finally {
      setPending(false)
    }
  }

  const remove = async (row: SpendEntry) => {
    if (
      !(await confirmDialog({
        title: "Delete this spend?",
        description: `${label} spend for ${monthLabel(row.periodStart)} will be removed.`,
        confirmLabel: "Delete",
        destructive: true,
      }))
    )
      return
    setPending(true)
    try {
      const r = await deleteAdSpend(row.id)
      if (!r.ok) return refused(r.error)
      toast.dismiss("ad-spend-validation")
      onChanged(row.periodStart.slice(0, 7), null)
      if (rows.length === 1) changeOpen(false) // nothing left to edit
      toast.success("Spend deleted.", { description: "It no longer counts towards that month." })
    } catch {
      refused("The spend was not deleted. Check your connection and try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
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
                inputMode="decimal"
                autoComplete="off"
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
                  <TableRow key={row.periodStart}>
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
                        // A month saved a moment ago has no id until the page has been read again.
                        disabled={pending || !row.id}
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
          <Button type="button" variant="ghost" onClick={() => changeOpen(false)}>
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
