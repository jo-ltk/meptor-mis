/**
 * Which notifications this browser has read and already popped up, per signed-in email. One copy in memory for the whole tab, so the badge
 * changes in the same moment something is read, wherever it was read (the bell or a pop-up), and saved to localStorage for the next visit
 * and other tabs. Reading keeps working when the browser refuses storage: the badge used to come back with the next poll.
 */
export type ReadState = { seen: ReadonlySet<string>; known: ReadonlySet<string> | null }

const KEEP = 200
const EMPTY: ReadState = { seen: new Set(), known: null }
const states = new Map<string, ReadState>()
const listeners = new Set<() => void>()

export const readStateKey = (email: string) => `meptor-mis:notifications:${email.toLowerCase()}`

function stored(key: string): ReadState {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? "null") as { seen?: unknown; known?: unknown } | null
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null)
    return { seen: new Set(ids(raw?.seen) ?? []), known: raw && ids(raw.known) ? new Set(ids(raw.known)) : null }
  } catch {
    return EMPTY
  }
}

/** Same object until something changes (useSyncExternalStore). */
export function readState(key: string): ReadState {
  let s = states.get(key)
  if (!s) states.set(key, (s = stored(key)))
  return s
}

const NO_IDS: ReadonlySet<string> = new Set()
const union = (a: ReadonlySet<string> | null, b: Iterable<string> | null): ReadonlySet<string> =>
  new Set([...(a ?? NO_IDS), ...(b ?? NO_IDS)])

function change(key: string, next: ReadState) {
  states.set(key, next)
  try {
    // Another tab may have read or announced more since: its ids are kept.
    const other = stored(key)
    const seen = [...union(other.seen, next.seen)].slice(-KEEP)
    const known = other.known || next.known ? [...union(other.known, next.known)].slice(-KEEP) : null
    window.localStorage.setItem(key, JSON.stringify({ seen, known }))
  } catch {
    /* storage refused: read for as long as this tab is open */
  }
  for (const l of listeners) l()
}

export function markRead(key: string, ids: readonly string[]) {
  const s = readState(key)
  if (ids.every((id) => s.seen.has(id))) return
  change(key, { ...s, seen: union(s.seen, ids) })
}

/** Remembers what this browser has been given, and returns what it knew before (null = first load ever). */
export function markKnown(key: string, ids: readonly string[]): ReadonlySet<string> | null {
  const s = readState(key)
  const before = s.known
  if (!before || ids.some((id) => !before.has(id))) change(key, { ...s, known: union(before, ids) })
  return before
}

const lastLists = new Map<string, readonly string[] | null>()
export const lastListKey = (email: string, organisationId: string) => `meptor-mis:notifications-last:${email.toLowerCase()}:${organisationId}`

/** The notifications this browser was given last in that organisation, so the badge has its number before the first answer. Null: never. */
export function lastList(key: string): readonly string[] | null {
  if (!lastLists.has(key)) {
    let ids: readonly string[] | null = null
    try {
      const raw = JSON.parse(window.localStorage.getItem(key) ?? "null") as unknown
      if (Array.isArray(raw)) ids = raw.filter((x): x is string => typeof x === "string")
    } catch {
      /* storage refused or not ours */
    }
    lastLists.set(key, ids)
  }
  return lastLists.get(key) ?? null
}

export function rememberList(key: string, ids: readonly string[]) {
  lastLists.set(key, ids)
  try {
    window.localStorage.setItem(key, JSON.stringify(ids.slice(0, KEEP)))
  } catch {
    /* storage refused: the badge waits for the first answer again next time */
  }
}

export function onReadStateChange(listener: () => void) {
  listeners.add(listener)
  // Read in another tab.
  const other = (e: StorageEvent) => {
    if (!e.key || !states.has(e.key)) return
    const s = readState(e.key)
    const theirs = stored(e.key)
    states.set(e.key, { seen: union(s.seen, theirs.seen), known: s.known || theirs.known ? union(s.known, theirs.known) : null })
    listener()
  }
  if (typeof window !== "undefined") window.addEventListener("storage", other)
  return () => {
    listeners.delete(listener)
    if (typeof window !== "undefined") window.removeEventListener("storage", other)
  }
}

export const NOTHING_READ = EMPTY
