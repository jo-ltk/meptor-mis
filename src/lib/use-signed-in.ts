"use client"

import { useEffect } from "react"
import { authClient } from "@/lib/auth-client"
import { siteConfig } from "@/config/site"

/** Whether the visitor has a session, for the public pages. False until the session is known, so the page stays static and fast. */
export function useSignedIn(): boolean {
  const { data } = authClient.useSession()
  return !!data?.user
}

/**
 * Signed-in visitors have no use for the public sign-up / demo forms: send them to the dashboard.
 * The session is validated by the server (useSession), so an expired cookie cannot loop, and the
 * public pages stay static. `replace` keeps the form out of the back-button history.
 */
export function useRedirectSignedInToDashboard(): void {
  const signedIn = useSignedIn()
  useEffect(() => {
    if (signedIn) window.location.replace(siteConfig.routes.dashboard)
  }, [signedIn])
}

export function useSignedInState(): "pending" | "in" | "out" {
  const { data, isPending } = authClient.useSession()
  if (data?.user) return "in"
  return isPending ? "pending" : "out"
}
