"use client"

import { useCallback, useRef } from "react"

/**
 * Wraps a "create" server action so every submit from this form mount carries the same random `submissionKey` and a
 * rising `submissionAttempt`. If the first save outlives the save timeout and staff press Save again, the server sees
 * attempt 2+ and returns the record the first attempt already saved instead of creating a duplicate
 * (src/lib/business-development/submission-retry.ts). A save that succeeded starts a new key at attempt 1: the page can
 * stay mounted (hidden) after it, and the next record entered there is a new one, not a retry.
 */
export function useSubmissionKey<R>(action: (form: FormData) => Promise<R>): (form: FormData) => Promise<R> {
  const key = useRef("")
  const attempts = useRef(0)
  return useCallback(
    (form: FormData) => {
      key.current ||= crypto.randomUUID()
      attempts.current += 1
      form.set("submissionKey", key.current)
      form.set("submissionAttempt", String(attempts.current))
      const sent = key.current
      const saved = () => {
        if (key.current !== sent) return
        key.current = ""
        attempts.current = 0
      }
      const result = action(form)
      result.then(
        (r) => {
          const refused = r as { error?: string; fields?: unknown } | null | undefined
          if (!refused?.error && !refused?.fields) saved()
        },
        (e: { digest?: unknown } | null) => {
          if (typeof e?.digest === "string" && e.digest.startsWith("NEXT_REDIRECT")) saved()
        },
      )
      return result
    },
    [action],
  )
}
