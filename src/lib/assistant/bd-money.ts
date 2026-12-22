import { sql } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import { bdReceived, livePaymentSql, type BdReceived } from "@/lib/business-development/received"
import type { Range } from "@/lib/dates"
import { formatMoney } from "@/lib/format"

export { bdReceived, type BdReceived }

/** Payments reversed in a range, by the date of the reversal. */
export async function bdReversed(db: DbOrTx, r: Range): Promise<{ currency: string; minor: number; reversals: number }[]> {
  const res = await db.execute(sql`
    SELECT p.currency, sum(p.amount_minor)::bigint AS minor, count(*)::int AS reversals
    FROM bd_payments p
    WHERE ${livePaymentSql("p")} AND p.reverses_payment_id IS NOT NULL AND payment_date BETWEEN ${r.from}::date AND ${r.to}::date
    GROUP BY p.currency ORDER BY p.currency`)
  const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as { currency: string; minor: string | number; reversals: number }[]
  return rows.map((x) => ({ currency: x.currency, minor: Number(x.minor), reversals: Number(x.reversals) }))
}

/** Recruitment income plus BD payments, currency by currency and never across currencies, as in the Income page's "Combined collected". */
export function combinedMoney(recruitment: readonly { currency: string; amount: number }[], bd: readonly BdReceived[], baseCurrency: string): string {
  const sum = new Map<string, number>()
  for (const x of recruitment) sum.set(x.currency, (sum.get(x.currency) ?? 0) + Math.round(x.amount * 100))
  for (const x of bd) sum.set(x.currency, (sum.get(x.currency) ?? 0) + x.minor)
  const rows = [...sum].filter(([, v]) => v !== 0)
  return (rows.length ? rows : [[baseCurrency, 0] as [string, number]]).map(([c, v]) => formatMoney(v / 100, c)).join(" + ")
}
