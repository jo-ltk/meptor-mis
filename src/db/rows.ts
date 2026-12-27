/** Rows of a raw `db.execute(…)`: PostgreSQL's driver answers with the list itself, PGlite with `{ rows }`. */
export function rowsOf<T = unknown>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  return (result as { rows?: T[] } | null | undefined)?.rows ?? []
}
