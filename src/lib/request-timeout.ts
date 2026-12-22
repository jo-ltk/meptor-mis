/** Longest a screen waits for data before it says so and offers to try again. Staff are asked to wait 10 seconds at most. */
export const READ_TIMEOUT_MS = 9_000
export const READ_TIMEOUT_MESSAGE = "The server did not answer in time. Please try again."

/**
 * A signal that ends a browser request after `ms`, or when `parent` does. `timedOut()` tells the two apart. Call `done()` once the answer
 * has been read. (AbortSignal.any is missing in browsers still in use.)
 */
export function timeoutSignal(ms: number, parent?: AbortSignal | null) {
  const controller = new AbortController()
  let late = false
  const timer = setTimeout(() => {
    late = true
    controller.abort()
  }, ms)
  const onParent = () => controller.abort()
  if (parent?.aborted) onParent()
  else parent?.addEventListener("abort", onParent, { once: true })
  return {
    signal: controller.signal,
    timedOut: () => late,
    done: () => {
      clearTimeout(timer)
      parent?.removeEventListener("abort", onParent)
    },
  }
}
