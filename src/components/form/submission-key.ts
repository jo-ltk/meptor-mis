"use client"

import { useCallback, useRef, useState } from "react"

/**
 * Wraps a "create" server action so every submit from this form mount carries the same random `submissionKey` and a
 * rising `submissionAttempt`. If the first save outlives the save timeout and staff press Save again, the server sees
 * attempt 2+ and returns the record the first attempt already saved instead of creating a duplicate
 * (src/lib/business-development/submission-retry.ts). A new form mount starts again at attempt 1.
 */
export function useSubmissionKey<R>(action: (form: FormData) => Promise<R>): (form: FormData) => Promise<R> {
  const [key] = useState<string>(() => crypto.randomUUID())
  const attempts = useRef(0)
  return useCallback(
    (form: FormData) => {
      attempts.current += 1
      form.set("submissionKey", key)
      form.set("submissionAttempt", String(attempts.current))
      return action(form)
    },
    [action, key],
  )
}
