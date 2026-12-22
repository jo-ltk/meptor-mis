"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { SaveTimeoutError, withSaveTimeout } from "@/lib/save-timeout"
import { isStaleServerAction, reloadForStaleAction, STALE_ACTION_MESSAGE } from "@/lib/stale-action"

/** The server ends an action by itself after ACTION_DEADLINE_MS (lib/api.ts); the browser stops waiting shortly after that. */
export const ACTION_TIMEOUT_MS = 15_000
export const ACTION_TIMEOUT_MESSAGE =
  "The server did not answer in time. Reload the page to see whether the change was saved, then try again if it was not."
export const ACTION_LOST_MESSAGE = "The server could not be reached, so this could not be confirmed. Check your connection, reload the page and try again."

/** A click that saves something: never sent twice, never pending for good, never failing without a word. */
export async function settleAction(work: () => Promise<unknown>, failed: (message: string) => void, ms = ACTION_TIMEOUT_MS): Promise<void> {
  try {
    await withSaveTimeout(Promise.resolve().then(work), ms)
  } catch (error) {
    // Next.js redirects travel as errors and must reach the router.
    if (String((error as { digest?: unknown } | null)?.digest ?? "").startsWith("NEXT_")) throw error
    // A deploy replaced this action's id: reload onto the new build once instead of a dead button.
    if (isStaleServerAction(error)) {
      failed(STALE_ACTION_MESSAGE)
      reloadForStaleAction()
      return
    }
    failed(error instanceof SaveTimeoutError ? ACTION_TIMEOUT_MESSAGE : ACTION_LOST_MESSAGE)
  }
}

/**
 * `[pending, run]` for a button that calls a server action. Used instead of useTransition, which is the wrong tool for this:
 *  - a transition holds back every state update made inside it until it ends. A confirmation popup opened inside one was never drawn, and
 *    the transition waited for its answer: "Deleting…" for good, with nothing sent to the server;
 *  - it stays pending until the refreshed page has been drawn, so a saved change still read "Saving…" on a slow connection;
 *  - a lost answer left it pending with no message.
 * Ask for confirmation BEFORE `run`, so that the time spent reading the question does not count.
 */
export function useAction(ms = ACTION_TIMEOUT_MS) {
  const [pending, setPending] = useState(false)
  const sending = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const run = useCallback(
    async (work: () => Promise<unknown>) => {
      if (sending.current) return
      sending.current = true
      setPending(true)
      try {
        await settleAction(work, (message) => mounted.current && toast.error(message, { id: "action-not-confirmed" }), ms)
      } finally {
        sending.current = false
        // Always reset: guarding on mounted left pending stuck when the panel remounted mid-save.
        setPending(false)
      }
    },
    [ms],
  )
  return [pending, run] as const
}

type Refusal = { ok: false; error: string }
/**
 * The answer of one server action, or a plain refusal when none arrives in time: for click handlers that keep their own busy flag. Without
 * it a lost answer left the row's button on "Restoring…" with no message.
 */
export async function answerOf<T extends { ok: boolean }>(call: () => Promise<T>, ms = ACTION_TIMEOUT_MS): Promise<T | Refusal> {
  let answer: T | Refusal = { ok: false, error: ACTION_LOST_MESSAGE }
  await settleAction(
    async () => {
      answer = await call()
    },
    (error) => (answer = { ok: false, error }),
    ms,
  )
  return answer
}
