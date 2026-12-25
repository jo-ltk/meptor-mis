/**
 * Monthly spend saved or deleted on this screen, and how it changes the figures before the refreshed page arrives. Pure, like
 * target-changes.ts: a change stops counting as soon as the server's own rows show it.
 */
import { AD_SPEND_MAX, moneyTooLarge, parseMoney } from "@/lib/money-input"

export type SpendEntry = { id: string; periodStart: string; amount: number; notes: string | null }
/** Month ("2026-12") → its new entry; null = deleted. */
export type SpendChanges = ReadonlyMap<string, { amount: number; notes: string | null } | null>

const monthOf = (r: { periodStart: string }) => r.periodStart.slice(0, 7)

export function pendingSpendChanges(changes: SpendChanges, rows: readonly SpendEntry[]): SpendChanges {
  const byMonth = new Map(rows.map((r) => [monthOf(r), r]))
  return new Map(
    [...changes].filter(([month, change]) => {
      const fresh = byMonth.get(month)
      return change === null ? !!fresh : !fresh || fresh.amount !== change.amount
    }),
  )
}

/** The rows with those changes applied, newest month first. An entry the server has not sent yet has an empty id. */
export function applySpendChanges(rows: readonly SpendEntry[], changes: SpendChanges): SpendEntry[] {
  if (!changes.size) return [...rows]
  const known = new Map(rows.map((r) => [monthOf(r), r]))
  const kept = rows.filter((r) => !changes.has(monthOf(r)))
  const changed = [...changes].flatMap(([month, change]) =>
    change ? [{ id: known.get(month)?.id ?? "", periodStart: `${month}-01`, ...change }] : [],
  )
  return [...kept, ...changed].sort((a, b) => b.periodStart.localeCompare(a.periodStart))
}

export const SPEND_ABOVE_ZERO = "Enter an amount above 0."
const amountProblem = (amount: number) => (amount <= 0 ? SPEND_ABOVE_ZERO : amount > AD_SPEND_MAX ? moneyTooLarge(AD_SPEND_MAX) : null)
/** Said under the amount while it is typed; what is not an amount at all is said on save. */
export function spendProblem(text: string): string | null {
  const money = parseMoney(text)
  return money.ok ? amountProblem(money.amount) : null
}

type SaveResult = { ok: true } | { ok: false; error: string }

/**
 * One press of "Save spend": check, save, then tell the screen. On success the figures get the change first, then the popup closes and
 * the message appears; nothing here waits for the page to refresh, which is what kept the popup open. On a refusal it stays open.
 */
export async function submitSpend(
  form: { month: string; amount: string; notes: string },
  ui: {
    save: (entry: { periodStart: string; amount: number; notes: string }) => Promise<SaveResult>
    invalid: (message: string) => void
    /** A second look at a very large amount; false keeps the popup open. */
    confirm?: (amount: number) => Promise<boolean>
    failed: (message: string) => void
    saved: (month: string, entry: { amount: number; notes: string | null }) => void
    close: () => void
  },
): Promise<boolean> {
  if (!/^\d{4}-\d{2}$/.test(form.month)) return (ui.invalid("Choose the month."), false)
  const money = parseMoney(form.amount)
  if (!money.ok) return (ui.invalid(money.error), false)
  const problem = amountProblem(money.amount)
  if (problem) return (ui.invalid(problem), false)
  if (ui.confirm && !(await ui.confirm(money.amount))) return false
  const notes = form.notes.trim()
  const result = await ui
    .save({ periodStart: `${form.month}-01`, amount: money.amount, notes })
    .catch((): SaveResult => ({ ok: false, error: "The spend was not saved. Check your connection and try again." }))
  if (!result.ok) return (ui.failed(result.error), false)
  ui.saved(form.month, { amount: money.amount, notes: notes || null })
  ui.close()
  return true
}

/**
 * One confirmed press of "Delete" on a month: the figures lose it, then the popup closes, whatever other months it lists. Nothing waits for
 * the page to refresh; the popup used to stay open on the old rows. On a refusal it stays open and says why.
 */
export async function deleteSpend(
  row: SpendEntry,
  ui: {
    remove: (id: string) => Promise<SaveResult>
    failed: (message: string) => void
    deleted: (month: string) => void
    close: () => void
  },
): Promise<boolean> {
  const result = await ui
    .remove(row.id)
    .catch((): SaveResult => ({ ok: false, error: "The spend was not deleted. Check your connection and try again." }))
  if (!result.ok) return (ui.failed(result.error), false)
  ui.deleted(monthOf(row))
  ui.close()
  return true
}

/** The month and the ones before it, newest first. */
export const recentMonths = (month: string, count: number) =>
  Array.from({ length: count }, (_, i) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1 - i, 1)).toISOString().slice(0, 7))
