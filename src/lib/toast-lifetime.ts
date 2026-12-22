/**
 * A second clock for toasts. Sonner stops its own while the tab is in the background or the pointer rests on the stack, and removes a toast
 * through requestAnimationFrame, which does not run in a background tab: a message could stay on screen for minutes and across pages.
 */
export const TOAST_MS = 2500
/** Time beyond a toast's own duration in which hovering or focusing may keep it readable. */
export const TOAST_GRACE_MS = 2000
/** No finished message stays longer than this, whatever duration it asked for. */
export const TOAST_MAX_MS = 6000

export type LiveToast = { id: string | number; type?: string; duration?: number; title?: unknown }

/** How long this toast may exist at all; null = until its work is done (loading) or it is closed (Infinity). */
export function toastLifetime(t: LiveToast): number | null {
  if (t.type === "loading" || t.duration === Infinity) return null
  return Math.min((t.duration ?? TOAST_MS) + TOAST_GRACE_MS, TOAST_MAX_MS)
}

/** Messages still drawn although none is alive: the toaster could not take them off the screen itself and must be drawn afresh. */
export const leftOnScreen = (drawn: number, alive: number) => drawn > 0 && alive === 0

/** Runs one timer per toast on screen and calls `expire` when its time is up. A toast updated in place starts again. */
export function createToastClock(expire: (id: string | number) => void) {
  const running = new Map<string | number, { of: string; timer: ReturnType<typeof setTimeout> | null }>()
  const stop = (id: string | number) => {
    const r = running.get(id)
    if (r?.timer) clearTimeout(r.timer)
    running.delete(id)
  }
  return {
    sync(toasts: readonly LiveToast[]) {
      const live = new Set(toasts.map((t) => t.id))
      for (const id of [...running.keys()]) if (!live.has(id)) stop(id)
      for (const t of toasts) {
        const of = `${t.type ?? ""}|${t.duration ?? ""}|${typeof t.title === "string" ? t.title : ""}`
        if (running.get(t.id)?.of === of) continue
        stop(t.id)
        const ms = toastLifetime(t)
        running.set(t.id, {
          of,
          timer:
            ms === null
              ? null
              : setTimeout(() => {
                  running.delete(t.id)
                  expire(t.id)
                }, ms),
        })
      }
    },
    clear() {
      for (const id of [...running.keys()]) stop(id)
    },
  }
}
