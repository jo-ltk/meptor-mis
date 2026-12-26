import { toast } from "sonner"

/** Code that is not part of the page. `now` is that code once it has arrived. */
export type OnDemand<T> = { now?: T; load: () => Promise<unknown> }

/** Runs when the page is up and the browser has nothing else to do. */
function whenIdle(run: () => void) {
  const wait = () => setTimeout(() => (window.requestIdleCallback ? window.requestIdleCallback(run) : run()), 1_500)
  if (document.readyState === "complete") wait()
  else window.addEventListener("load", wait, { once: true })
}

/** Loaded when somebody reaches for it. With `soon` also once the page is idle, so that the first press opens at once. */
export function onDemand<T>(load: () => Promise<T>, soon = false): OnDemand<T> {
  let loading: Promise<unknown> | undefined
  const code: OnDemand<T> = {
    load: () =>
      (loading ??= load().then(
        (loaded) => (code.now = loaded),
        (error) => {
          // The next try asks again.
          loading = undefined
          throw error
        },
      )),
  }
  if (soon && typeof window !== "undefined") whenIdle(() => void code.load().catch(() => {}))
  return code
}

export const notLoaded = () => void toast.error("This could not be opened. Check your connection, then reload the page.", { id: "not-loaded" })

/** Runs `then` at once when the code is there, else as soon as it is. (Suspense would hold it back for up to 300 ms.) */
export function whenLoaded(code: OnDemand<unknown>, then: () => void, failed: () => void = notLoaded) {
  if (code.now) then()
  else code.load().then(then, failed)
}
