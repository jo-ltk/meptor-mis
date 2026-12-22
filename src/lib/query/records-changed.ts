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

/** Everything on screen is asked for again now, the rest the next time it is opened. */
export function recordsChanged(client: QueryClient) {
  for (const queryKey of RECORD_QUERY_KEYS) void client.invalidateQueries({ queryKey })
}

/** Call after any save, status change, archive, restore, complete or delete made from the browser. */
export function useRecordsChanged() {
  const client = useContext(QueryClientContext)
  return useCallback(() => {
    if (client) recordsChanged(client)
  }, [client])
}
