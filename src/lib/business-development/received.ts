import { sql, type SQL } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import { executeRows } from "@/db/schema-requirements"
import type { Range } from "@/lib/dates"

export type BdReceived = { currency: string; minor: number; payments: number }

/** SQL condition: the payment and its company are both live, as in the payments register. `alias` names bd_payments. */
export const livePaymentSql = (alias: string) => sql`${sql.identifier(alias)}.archived_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM bd_companies c WHERE c.id = ${sql.identifier(alias)}.company_id AND c.archived_at IS NOT NULL)`

/**
 * Business Development payments received, one list per range, in a single statement. This is the one definition behind "BD payments
 * received" and every combined income total (Dashboard, Income, Weekly, Monthly, exports, assistant): by payment date, a reversal taken
 * off on its own date, archived payments and companies left out. `extra` narrows the rows (an employee's own companies).
 */
export async function bdReceived(db: DbOrTx, ranges: readonly Range[], extra?: SQL): Promise<BdReceived[][]> {
  if (!ranges.length) return []
  const received = receivedIn(ranges, extra)
  return received.of(executeRows<Row>(await db.execute(received.read)))
}

type Row = Record<string, string | number>
/** The same as a query and the reading of its answer, to be read together with other figures. */
export function receivedIn(ranges: readonly Range[], extra: SQL = sql``) {
  const inside = (r: Range) => sql`p.payment_date BETWEEN ${r.from}::date AND ${r.to}::date`
  const columns = ranges.map(
    (r, i) => sql`,
      coalesce(sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount_minor ELSE -p.amount_minor END) FILTER (WHERE ${inside(r)}), 0)::bigint AS ${sql.raw(`m${i}`)},
      count(*) FILTER (WHERE p.reverses_payment_id IS NULL AND ${inside(r)})::int AS ${sql.raw(`n${i}`)}`,
  )
  return {
    read: sql<Row>`
    SELECT p.currency${sql.join(columns)} FROM bd_payments p WHERE ${livePaymentSql("p")} ${extra} GROUP BY p.currency ORDER BY p.currency`,
    of: (rows: Row[]): BdReceived[][] =>
      ranges.map((_, i) => rows.map((x) => ({ currency: String(x.currency), minor: Number(x[`m${i}`]), payments: Number(x[`n${i}`]) }))),
  }
}
