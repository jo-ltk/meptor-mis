/** What the search popup says about records. Exactly one of these at a time: never "Searching…" together with "No results". */
export type RecordSearchState = "off" | "searching" | "found" | "none" | "failed"

export function recordSearchState(s: { searchable: boolean; answered: boolean; records: number; failed?: boolean }): RecordSearchState {
  if (!s.searchable) return "off"
  if (!s.answered) return "searching"
  if (s.records) return "found"
  return s.failed ? "failed" : "none"
}

/** The one line for that state; null when the records themselves, or the pages, are the answer. */
export function recordSearchMessage(state: RecordSearchState, q: string): string | null {
  if (state === "searching") return "Searching records…"
  if (state === "failed") return "Records could not be searched. Check your connection and try again."
  return state === "none" ? `No results: no records match “${q}”.` : null
}
