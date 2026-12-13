"use client"

import { authClient } from "@/lib/auth-client"

/** Whether the visitor has a session, for the public pages. False until the session is known, so the page stays static and fast. */
export function useSignedIn(): boolean {
  const { data } = authClient.useSession()
  return !!data?.user
}
