/**
 * Income records saved or deleted on this screen, and how they change the figures above the list before the refreshed page arrives. Pure,
 * like spend-changes.ts. The rules are the reporting engine's own (byStatus, outstanding): a change stops counting as soon as the server's
 * rows show it, and rows and figures always come in the same payload.
 */
import { inRange, type Range } from "@/lib/dates"

export type LiveIncome = {
  id: string
  currency: string
  status: string
  amount: number
  incomeDate: string
  invoiceDate: string | null
  /** Payments dated in the period, and up to the date outstanding is counted at. */
  collected: number
  paidToDate: number
}
/** `row` null = it left this list (deleted, or moved to the other income section). `created` = the page did not have it yet. */
export type IncomeChange = {
  row: LiveIncome | null
  created: boolean
  /** The record as it was, for one the page was not sent (found by searching). */
  before?: LiveIncome
  /** A payment was recorded: the change stands until the server's row holds the money too, not only the status. */
  payment?: { paid: number; lastPayment: string }
}
export type IncomeChanges = ReadonlyMap<string, IncomeChange>
export type IncomeBasis = { range: Range; asOf: string }
export type IncomeFigures = { proposed: number; expected: number; outstanding: number; collected: number }

const round2 = (n: number) => Math.round(n * 100) / 100
const INVOICED = ["invoiced", "partly_paid", "paid"]

/** What one record adds to each figure. */
export function figuresOf(r: LiveIncome, { range, asOf }: IncomeBasis): IncomeFigures {
  const open = INVOICED.includes(r.status) && (r.invoiceDate ?? r.incomeDate) <= asOf
  const dated = inRange(r.incomeDate, range)
  return {
    proposed: r.status === "proposed" && dated ? r.amount : 0,
    expected: r.status === "expected" && dated ? r.amount : 0,
    outstanding: open ? Math.max(r.amount - r.paidToDate, 0) : 0,
    collected: r.status === "cancelled" ? 0 : r.collected,
  }
}

/** A record's payments as the figures count them. */
export function paidParts(payments: readonly { date: string; amount: number }[], { range, asOf }: IncomeBasis) {
  const sum = (keep: (date: string) => boolean) => round2(payments.reduce((a, p) => (keep(p.date) ? a + p.amount : a), 0))
  return { paid: sum(() => true), collected: sum((d) => inRange(d, range)), paidToDate: sum((d) => d <= asOf) }
}

/**
 * The payments of a record just saved. Saving it as "paid" records what was still open as one payment, dated with the invoice (or the
 * income) and never in the future, exactly as saveIncomeRecord does.
 */
export function paidPartsAfterSave(
  saved: { status: string; amount: number; incomeDate: string; invoiceDate: string | null },
  before: { paid: number; collected: number; paidToDate: number } | null,
  today: string,
  { range, asOf }: IncomeBasis,
) {
  const now = { paid: before?.paid ?? 0, collected: before?.collected ?? 0, paidToDate: before?.paidToDate ?? 0 }
  const rest = saved.status === "paid" ? round2(saved.amount - now.paid) : 0
  if (rest <= 0) return now
  const wanted = saved.invoiceDate && saved.invoiceDate >= saved.incomeDate ? saved.invoiceDate : saved.incomeDate
  const on = wanted > today ? today : wanted
  return {
    paid: round2(now.paid + rest),
    collected: round2(now.collected + (inRange(on, range) ? rest : 0)),
    paidToDate: round2(now.paidToDate + (on <= asOf ? rest : 0)),
  }
}

const same = (a: LiveIncome, b: LiveIncome) =>
  a.currency === b.currency &&
  a.status === b.status &&
  a.amount === b.amount &&
  a.incomeDate === b.incomeDate &&
  (a.invoiceDate ?? "") === (b.invoiceDate ?? "")

const sameMoney = (a: LiveIncome, b: LiveIncome) => a.collected === b.collected && a.paidToDate === b.paidToDate

/** A record after one more payment, exactly as recordIncomePayment stores it. */
export function incomeAfterPayment(
  row: LiveIncome & { paid: number; lastPayment: string | null },
  payment: { date: string; amount: number },
  { range, asOf }: IncomeBasis,
): IncomeChange {
  const paid = round2(row.paid + payment.amount)
  return {
    created: false,
    before: row,
    payment: { paid, lastPayment: row.lastPayment && row.lastPayment > payment.date ? row.lastPayment : payment.date },
    row: {
      ...row,
      status: paid >= row.amount ? "paid" : "partly_paid",
      collected: round2(row.collected + (inRange(payment.date, range) ? payment.amount : 0)),
      paidToDate: round2(row.paidToDate + (payment.date <= asOf ? payment.amount : 0)),
    },
  }
}

/** A list row with a payment recorded on this screen. */
export function withPayment<T extends LiveIncome & { paid: number; lastPayment: string | null }>(
  row: T,
  change: IncomeChange | undefined,
): T {
  if (!change?.payment || !change.row) return row
  const { status, collected, paidToDate } = change.row
  return { ...row, ...change.payment, status, collected, paidToDate }
}

/** Whether the page would list this record for the period at all; a saved record outside it never "arrives". */
const listed = (r: LiveIncome, range: Range) => inRange(r.incomeDate, range) || inRange(r.invoiceDate, range) || r.collected !== 0

export function pendingIncomeChanges(changes: IncomeChanges, data: readonly LiveIncome[], range: Range): IncomeChanges {
  const fresh = new Map(data.map((r) => [r.id, r]))
  return new Map(
    [...changes].filter(([id, change]) => {
      const now = fresh.get(id)
      if (!change.row) return !!now
      if (!now) return !!change.before || (change.created && listed(change.row, range))
      return !same(now, change.row) || (!!change.payment && !sameMoney(now, change.row))
    }),
  )
}

/** The server's figures for one currency with those changes applied. */
export function applyIncomeChanges(
  figures: IncomeFigures,
  currency: string,
  changes: IncomeChanges,
  data: readonly LiveIncome[],
  basis: IncomeBasis,
): IncomeFigures {
  const out = { ...figures }
  const add = (r: LiveIncome | null | undefined, sign: 1 | -1) => {
    if (!r || r.currency !== currency) return
    const f = figuresOf(r, basis)
    for (const k of Object.keys(f) as (keyof IncomeFigures)[]) out[k] += sign * f[k]
  }
  for (const [id, change] of changes) {
    add(
      data.find((r) => r.id === id) ?? change.before,
      -1,
    )
    add(change.row, 1)
  }
  for (const k of Object.keys(out) as (keyof IncomeFigures)[]) out[k] = Math.max(round2(out[k]), 0)
  return out
}
