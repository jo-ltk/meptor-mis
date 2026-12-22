/**
 * The one clock for toasts. Sonner stops its own while the tab is in the background or the pointer rests on the stack, and takes a toast off
 * the screen through requestAnimationFrame, which does not run in a background tab: a message could stay for minutes and across pages. This
 * clock goes by the time of day, not by one timer per toast (a background tab delays timers too), and applies to every kind of toast alike.
 */
export const TOAST_MS = 2500
/** Time beyond a toast's own duration in which hovering or focusing may keep it readable. */
export const TOAST_GRACE_MS = 2000
/** No message stays longer than this, whatever its type and whatever duration it asked for. A second under the 6 s staff were promised, for the check itself and the closing animation. */
export const TOAST_MAX_MS = 5000
/** A "working on it" toast whose work never reports back. Longer than any save waits (save-timeout.ts). */
export const TOAST_LOADING_MAX_MS = 60_000

export type LiveToast = { id: string | number; type?: string; duration?: number; title?: unknown }

/** How long this toast may exist at all. Always a number: no type, id or duration is exempt. */
export function toastLifetime(t: LiveToast): number {
  if (t.type === "loading") return TOAST_LOADING_MAX_MS
  return Math.min((t.duration || TOAST_MS) + TOAST_GRACE_MS, TOAST_MAX_MS)
}

/** More messages are drawn than are alive: the toaster could not take one off the screen itself and must be drawn afresh (it redraws the live ones). */
export const leftOnScreen = (drawn: number, alive: number) => drawn > alive

/** Remembers when each toast appeared and says which are over their time. A toast that changes in place starts again. */
export function createToastClock(expire: (id: string | number) => void) {
  const born = new Map<string | number, { of: string; at: number; ms: number }>()
  return {
    /** Call with the toasts that are alive now: when they change, on a steady tick, and when the tab comes back into view. */
    sweep(toasts: readonly LiveToast[], now = Date.now()) {
      const live = new Set(toasts.map((t) => t.id))
      for (const id of [...born.keys()]) if (!live.has(id)) born.delete(id)
      for (const t of toasts) {
        const of = `${t.type ?? ""}|${t.duration ?? ""}|${typeof t.title === "string" ? t.title : ""}`
        const known = born.get(t.id)
        if (known?.of !== of) born.set(t.id, { of, at: now, ms: toastLifetime(t) })
        else if (now - known.at >= known.ms) {
          born.delete(t.id)
          expire(t.id)
        }
      }
    },
  }
}
