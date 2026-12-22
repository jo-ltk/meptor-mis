"use client"

import { useCallback, useState } from "react"
import { createSubmissionSender } from "./submission-sender"

/**
 * Wraps a "create" server action so every submit from this form mount carries the same random `submissionKey` and a
 * rising `submissionAttempt`. If the first save outlives the save timeout and staff press Save again, the server sees
 * attempt 2+ and returns the record the first attempt already saved instead of creating a duplicate
 * (src/lib/business-development/submission-retry.ts). A save that succeeded starts a new key at attempt 1: the page can
 * stay mounted (hidden) after it, and the next record entered there is a new one, not a retry.
 */
export function useSubmissionKey<R>(action: (form: FormData) => Promise<R>): (form: FormData) => Promise<R> {
  const [send] = useState(() => createSubmissionSender<R>())
  return useCallback((form: FormData) => send(action, form), [send, action])
}
