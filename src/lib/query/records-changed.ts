"use client"

import { useCallback, useContext } from "react"
import { QueryClientContext, type QueryClient } from "@tanstack/react-query"
import { apiKey } from "./api"

/**
 * What the browser itself keeps from the server (src/lib/query/api.ts): an open record's details, a candidate's or employer's vacancies
 * and CV sharing, and the bell. A server action's revalidatePath never reaches these, so a saved vacancy still read as before in the
 * employer's record for up to 30 s.
 */
export const RECORD_QUERY_KEYS = [["lead-detail"], ["candidate-recruitment"], ["employer-recruitment"], apiKey("/notifications")] as const

/**
 * Everything on screen is asked for again now. The rest is dropped, not only marked as old: a record opened next showed its old history
 * and CV sharing first and changed a moment later.
 */
export type RecordQueryName = "lead-detail" | "candidate-recruitment" | "employer-recruitment" | "notifications"

/**
 * `only` scopes the refetch: invalidating every record query after every save queued three or four
 * server actions behind each other (Next runs them one at a time), so saves took 5–20 s to settle
 * and panels that already held the fresh answer were re-read anyway.
 */
export function recordsChanged(client: QueryClient, only?: readonly RecordQueryName[]) {
  for (const queryKey of RECORD_QUERY_KEYS.filter((k) => !only || only.includes(k[0] as RecordQueryName))) {
    client.removeQueries({ queryKey, type: "inactive" })
    void client.invalidateQueries({ queryKey })
  }
}

/** Call after any save, status change, archive, restore, complete or delete made from the browser. */
export function useRecordsChanged(only?: readonly RecordQueryName[]) {
  const client = useContext(QueryClientContext)
  const scope = only?.join(",")
  return useCallback(() => {
    if (client) recordsChanged(client, scope ? (scope.split(",") as RecordQueryName[]) : undefined)
  }, [client, scope])
}
