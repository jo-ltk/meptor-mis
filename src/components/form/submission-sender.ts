/** A second identical submit within this time is the same click, not a new attempt. Just above the server's own save limit. */
export const SAME_SUBMIT_MS = 10_000

const TOKENS = new Set(["submissionKey", "submissionAttempt"])
const sameEntries = (a: FormData, b: FormData) => {
  const list = (f: FormData) => [...f.entries()].filter(([k]) => !TOKENS.has(k))
  const [x, y] = [list(a), list(b)]
  return x.length === y.length && x.every(([k, v], i) => y[i][0] === k && y[i][1] === v)
}

/**
 * Sends a "create" form with a `submissionKey` that stays the same until the save succeeds, and a rising
 * `submissionAttempt` (see submission-key.ts). While a save is on its way, a second submit of the same values (double click,
 * Enter plus click) gets the first one's result instead of queueing another request behind it.
 */
export function createSubmissionSender<R>(newKey: () => string = () => crypto.randomUUID()) {
  let key = ""
  let attempts = 0
  let inFlight: { form: FormData; result: Promise<R>; startedAt: number } | null = null
  return (action: (form: FormData) => Promise<R>, form: FormData): Promise<R> => {
    if (inFlight && inFlight.form !== form && Date.now() - inFlight.startedAt < SAME_SUBMIT_MS && sameEntries(inFlight.form, form)) {
      form.set("submissionKey", key)
      form.set("submissionAttempt", String(attempts))
      return inFlight.result
    }
    key ||= newKey()
    attempts += 1
    form.set("submissionKey", key)
    form.set("submissionAttempt", String(attempts))
    const sent = key
    const saved = () => {
      if (key !== sent) return
      key = ""
      attempts = 0
    }
    const result = action(form)
    const current = { form, result, startedAt: Date.now() }
    inFlight = current
    const settled = () => {
      if (inFlight === current) inFlight = null
    }
    result.then(
      (r) => {
        settled()
        const refused = r as { error?: string; fields?: unknown } | null | undefined
        if (!refused?.error && !refused?.fields) saved()
      },
      (e: { digest?: unknown } | null) => {
        settled()
        if (typeof e?.digest === "string" && e.digest.startsWith("NEXT_REDIRECT")) saved()
      },
    )
    return result
  }
}
