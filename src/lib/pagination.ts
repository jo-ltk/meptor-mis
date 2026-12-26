/**
 * Deterministic keyset ("cursor") pagination helpers.
 *
 * Stable sorting + opaque cursor encoding so pages cannot duplicate/skip records when the sort
 * key is unique. No `any`; no organisation trust from the client — callers re-check org/RLS.
 */

import { sql, type SQL } from "drizzle-orm"

export type CursorPage<T> = {
  rows: T[]
  /** Opaque cursor for the next page, or null when no more rows. */
  nextCursor: string | null
  /** Whether another page exists. */
  hasMore: boolean
  /** Page size actually returned. */
  pageSize: number
}

export type KeysetCursor = {
  /** Last row's sort value (stringified deterministically). */
  k: string
  /** Last row's tiebreaker id. */
  id: string
}

const BASE64URL = (s: string) => Buffer.from(s, "utf8").toString("base64url")
const FROM_BASE64URL = (s: string) => Buffer.from(s, "base64url").toString("utf8")

/** Encode a keyset cursor. */
export function encodeCursor(cursor: KeysetCursor): string {
  return BASE64URL(JSON.stringify({ k: cursor.k, id: cursor.id }))
}

/** Decode + validate a keyset cursor. Returns null for invalid/tampered/unknown shapes (fail safe → first page). */
export function decodeCursor(raw: string | null | undefined): KeysetCursor | null {
  if (!raw) return null
  try {
    const obj: unknown = JSON.parse(FROM_BASE64URL(raw))
    if (!obj || typeof obj !== "object") return null
    const o = obj as Record<string, unknown>
    if (typeof o.k !== "string" || typeof o.id !== "string" || !o.id) return null
    return { k: o.k, id: o.id }
  } catch {
    return null
  }
}

/**
 * Split a `limit + 1` query result into a page + nextCursor.
 * `getSortKey`/`getId` extract the stable key + tiebreaker from each row.
 */
export function splitCursorPage<T>(
  rowsPlusOne: T[],
  pageSize: number,
  getSortKey: (row: T) => string,
  getId: (row: T) => string,
): CursorPage<T> {
  const hasMore = rowsPlusOne.length > pageSize
  const rows = hasMore ? rowsPlusOne.slice(0, pageSize) : rowsPlusOne
  const last = rows[rows.length - 1]
  const nextCursor = hasMore && last ? encodeCursor({ k: getSortKey(last), id: getId(last) }) : null
  return { rows, nextCursor, hasMore, pageSize }
}

/** Clamp page size 1..max; default when invalid. */
export function clampPageSize(n: unknown, def = 50, max = 100): number {
  const v = typeof n === "number" ? n : Number.parseInt(String(n ?? ""), 10)
  if (!Number.isFinite(v)) return def
  return Math.min(Math.max(Math.trunc(v), 1), max)
}

/** Sort-key extraction that is stable for Date/string/number/id. */
export function stableKey(v: unknown): string {
  if (v instanceof Date) return v.toISOString()
  if (typeof v === "string") return v
  if (typeof v === "number" || typeof v === "bigint") return String(v)
  if (v === null || v === undefined) return ""
  return String(v)
}

/* ---- Bidirectional keyset pagination (next and previous) over a (sort key, id) pair. ---- */

export type PageDirection = "next" | "prev"
export type KeyType = "text" | "date" | "timestamptz"

/** Cursor strings carry their direction: "n.<payload>" moves forward, "p.<payload>" moves back. Invalid input -> first page. */
export function encodeDirCursor(dir: PageDirection, cursor: KeysetCursor): string {
  return `${dir === "prev" ? "p" : "n"}.${encodeCursor(cursor)}`
}
export function parseDirCursor(raw: string | null | undefined): { dir: PageDirection; cursor: KeysetCursor | null } {
  if (!raw || raw[1] !== ".") return { dir: "next", cursor: null }
  const cursor = decodeCursor(raw.slice(2))
  if (!cursor) return { dir: "next", cursor: null }
  return { dir: raw[0] === "p" ? "prev" : "next", cursor }
}

const CURSOR_ID = { uuid: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, bigint: /^\d{1,18}$/ }
const CURSOR_KEY = {
  date: /^\d{4}-\d\d-\d\d$/,
  timestamptz: /^\d{4}-\d\d-\d\d[ T]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?(Z|[+-](0\d|1[0-4])(:?[0-5]\d)?)?$/,
}
/** A changed cursor must not reach the ::uuid and ::date casts, where it is a database error. */
export function castable(cur: KeysetCursor, keyType: KeyType, idType: keyof typeof CURSOR_ID = "uuid"): boolean {
  if (!CURSOR_ID[idType].test(cur.id)) return false
  if (keyType === "text") return !cur.k.includes("\0")
  if (!CURSOR_KEY[keyType].test(cur.k)) return false
  const day = cur.k.slice(0, 10)
  const parsed = new Date(`${day}T00:00:00Z`)
  return day >= "0001" && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day) // 31 February
}

/**
 * Row-value predicate selecting the rows after (dir "next") or before (dir "prev") the cursor in the list's display order.
 * `sortDesc` is the DISPLAY order. `keyExpr`/`idExpr` are SQL fragments (columns). Values are bound parameters, never concatenated.
 * A cursor whose values do not fit the types counts as no cursor.
 */
export function keysetPredicate(
  keyExpr: SQL | unknown,
  idExpr: SQL | unknown,
  cur: KeysetCursor | null,
  dir: PageDirection,
  sortDesc: boolean,
  keyType: KeyType = "text",
  idType: "uuid" | "bigint" = "uuid",
): SQL | undefined {
  if (!cur || !castable(cur, keyType, idType)) return undefined
  const after = dir === "next"
  const less = sortDesc === after // desc + next => "<"; asc + prev => "<"
  const cast = sql.raw(keyType === "text" ? "text" : keyType)
  const idCast = sql.raw(idType)
  return less
    ? sql`(${keyExpr}, ${idExpr}) < (${cur.k}::${cast}, ${cur.id}::${idCast})`
    : sql`(${keyExpr}, ${idExpr}) > (${cur.k}::${cast}, ${cur.id}::${idCast})`
}

/** ORDER BY direction to use for the query: reversed when walking backwards (rows are re-reversed by finishKeysetPage). */
export function queryDescending(sortDesc: boolean, dir: PageDirection): boolean {
  return dir === "prev" ? !sortDesc : sortDesc
}

export type KeysetPage<T> = {
  rows: T[]
  nextCursor: string | null
  prevCursor: string | null
  hasNext: boolean
  hasPrev: boolean
  pageSize: number
}

/** Turn a `size + 1` result (fetched in query order) into a page in display order with both cursors. */
export function finishKeysetPage<T>(
  rowsPlusOne: T[],
  size: number,
  dir: PageDirection,
  hadCursor: boolean,
  getKey: (r: T) => string,
  getId: (r: T) => string,
): KeysetPage<T> {
  const more = rowsPlusOne.length > size
  let rows = more ? rowsPlusOne.slice(0, size) : rowsPlusOne
  if (dir === "prev") rows = [...rows].reverse()
  const hasNext = dir === "prev" ? hadCursor : more
  const hasPrev = dir === "prev" ? more : hadCursor
  const first = rows[0],
    last = rows[rows.length - 1]
  return {
    rows,
    nextCursor: hasNext && last ? encodeDirCursor("next", { k: getKey(last), id: getId(last) }) : null,
    prevCursor: hasPrev && first ? encodeDirCursor("prev", { k: getKey(first), id: getId(first) }) : null,
    hasNext,
    hasPrev,
    pageSize: size,
  }
}

/**
 * Keyset paging over rows that are already in memory (the reporting engine aggregates whole periods, so recruitment
 * records are filtered in memory). Same cursor format and semantics as the SQL helpers, so Previous/Next behave the same.
 * `getKey` must compare correctly as a plain string (ISO dates do); ties are broken by `getId`.
 */
export function pageInMemory<T>(
  rows: readonly T[],
  rawCursor: string | null | undefined,
  size: number,
  getKey: (r: T) => string,
  getId: (r: T) => string,
  sortDesc = true,
): KeysetPage<T> & { total: number; offset: number } {
  const cmp = (a: { k: string; id: string }, b: { k: string; id: string }) => {
    const c = a.k < b.k ? -1 : a.k > b.k ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    return sortDesc ? -c : c
  }
  // Decorate once: extracting the key/id inside the sort comparator allocated two objects per comparison
  // (the candidates list sorts every matching lead on each request).
  const decorated = rows.map((r) => ({ r, k: getKey(r), id: getId(r) })).sort(cmp)
  const sorted = decorated.map((d) => d.r)
  const { dir, cursor } = parseDirCursor(rawCursor)
  let page: KeysetPage<T>
  if (!cursor) page = finishKeysetPage(sorted.slice(0, size + 1), size, "next", false, getKey, getId)
  else if (dir === "next")
    page = finishKeysetPage(
      decorated
        .filter((d) => cmp(d, cursor) > 0)
        .slice(0, size + 1)
        .map((d) => d.r),
      size,
      "next",
      true,
      getKey,
      getId,
    )
  else
    page = finishKeysetPage(
      decorated
        .filter((d) => cmp(d, cursor) < 0)
        .slice(-(size + 1))
        .reverse()
        .map((d) => d.r),
      size,
      "prev",
      true,
      getKey,
      getId,
    )
  // A cursor from before a filter change can point past every row that still matches: that used to render an
  // empty page labelled "Showing 0 of N" with a Previous button into the old filter. Land on the first page
  // of the current filter instead, so the rows and the label agree.
  if (!page.rows.length && sorted.length) page = finishKeysetPage(sorted.slice(0, size + 1), size, "next", false, getKey, getId)
  // Position of the page's first row in the full ordered list, so the pager can say "Showing 51–100 of 163".
  const head = page.rows[0]
  const offset = head
    ? Math.max(
        0,
        decorated.findIndex((d) => d.id === getId(head) && d.k === getKey(head)),
      )
    : 0
  return { ...page, total: sorted.length, offset }
}
