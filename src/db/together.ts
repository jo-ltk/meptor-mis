import * as drizzle from "drizzle-orm"
import { is, SQL, sql, type SQLWrapper } from "drizzle-orm"
import type { DbOrTx } from "./index"
import { executeRows } from "./schema-requirements"

type Select = PromiseLike<unknown[]> & SQLWrapper
type Rows<Q> = Q extends SQL<infer T> ? T[] : Q extends PromiseLike<infer R> ? R : never
type Plan = { fields: unknown[]; joinsNotNullableMap?: Record<string, boolean> }

// Drizzle's own row reader, so every column is converted and every empty left join is null exactly as in a normal select. Its types leave it out.
const { mapResultRow } = drizzle as unknown as {
  mapResultRow: (fields: unknown[], row: unknown[], joins?: Record<string, boolean>) => unknown
}

/**
 * Several selects as one statement; the answers come back in order, as if each had been awaited. The queries of a transaction share one
 * connection and wait for each other, so every statement saved is a round trip saved. Row level security applies as always.
 * Written SQL (sql<Row>`SELECT ...`) is allowed too: its values arrive as JSON, so dates are text and bigints are numbers.
 */
export async function together<T extends readonly (Select | SQL)[]>(
  db: DbOrTx,
  ...reads: T
): Promise<{ -readonly [K in keyof T]: Rows<T[K]> }> {
  const plans = reads.map((q) => (is(q, SQL) ? null : (q as unknown as { _prepare: () => Plan })._prepare()))
  const parts = reads.map((q, i) => {
    const columns = plans[i]?.fields.map((_, n) => `c${n}`).join()
    return columns
      ? sql`(SELECT coalesce(json_agg(json_build_array(${sql.raw(columns)})), '[]'::json) FROM ${q} t(${sql.raw(columns)}))`
      : sql`(SELECT coalesce(json_agg(t), '[]'::json) FROM (${q}) t)`
  })
  const [{ answers }] = executeRows<{ answers: unknown[][] }>(
    await db.execute(sql`SELECT json_build_array(${sql.join(parts, sql`, `)}) AS answers`),
  )
  return answers.map((rows, i) => {
    const plan = plans[i]
    return plan ? rows.map((row) => mapResultRow(plan.fields, row as unknown[], plan.joinsNotNullableMap)) : rows
  }) as { -readonly [K in keyof T]: Rows<T[K]> }
}
