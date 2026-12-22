/**
 * A deploy replaces server-action ids. A tab opened before it (or a fresh window racing the deploy) can send an
 * action id the new server no longer knows: Next answers "Server Action … was not found on the server".
 * Nothing was saved, but the entries are still on screen — the fix is one reload onto the new build, with the
 * typed values carried over (ValidatedForm stores them), never a dead end that loses the form.
 */
export const STALE_ACTION_MESSAGE =
  "The app was updated while this page was open, so this could not be saved yet. Your entries are kept — the page will reload once, then press Save again."

export function isStaleServerAction(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "")
  return /server action[^.]*was not found on the server|failed to find server action/i.test(message)
}

const RELOAD_KEY = "meptor-mis:stale-action-reload"
const DRAFT_KEY = "meptor-mis:stale-action-draft"

/** Reload at most once a minute for this: if the new build is broken too, staff get the message instead of a loop. */
export function reloadForStaleAction(now = Date.now()): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0)
    if (now - last < 60_000) return false
    window.sessionStorage.setItem(RELOAD_KEY, String(now))
  } catch {
    // Storage blocked: still reload once — the message alone loses the form.
  }
  window.location.reload()
  return true
}

export type FormDraft = { path: string; values: Record<string, string>; at: number }

/** Keep what was typed across the reload. Files cannot be carried; everything else can. */
export function storeFormDraft(path: string, data: FormData, now = Date.now()): void {
  const values: Record<string, string> = {}
  for (const [name, value] of data.entries()) if (typeof value === "string" && value) values[name] = value
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ path, values, at: now } satisfies FormDraft))
  } catch {
    // Storage full/blocked: the reload still happens, only the carry-over is lost.
  }
}

/** The draft for this page, without clearing it: several forms share a page, only its own may claim it. */
export function peekFormDraft(path: string, now = Date.now()): Record<string, string> | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const draft = JSON.parse(raw) as FormDraft
    if (draft.path !== path || now - draft.at > 10 * 60_000 || !draft.values || typeof draft.values !== "object") return null
    return draft.values
  } catch {
    return null
  }
}

export function clearFormDraft(): void {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY)
  } catch {
    // Nothing to clear if storage is blocked.
  }
}
