"use client"

import { useEffect, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"

/**
 * Backstop for the browser query cache: rendered by the signed-in layout with the identity the server resolved for this
 * render (user, organisation, role, demo-role preview). If that identity ever changes without a full page load, every
 * cached answer is dropped and the screens on view ask again, so nothing cached for one user or organisation is shown for
 * another. The identity changes themselves (organisation switch, invitation accept, demo role preview) reload the page.
 */
export function QueryScope({ scope }: { scope: string }) {
  const client = useQueryClient()
  const seen = useRef(scope)
  useEffect(() => {
    if (seen.current === scope) return
    seen.current = scope
    client.removeQueries({ type: "inactive" })
    void client.resetQueries({ type: "active" })
  }, [scope, client])
  return null
}
