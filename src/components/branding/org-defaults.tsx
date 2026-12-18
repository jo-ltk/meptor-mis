"use client"

import { useEffect } from "react"
import { useTheme } from "next-themes"
import { useSidebar } from "@/components/ui/sidebar"

/**
 * Applies the organisation's preferred theme and sidebar state through the EXISTING next-themes / sidebar controls
 * (no second theme system). The theme is applied once per saved organisation setting, so a user's own light/dark choice
 * still wins until an administrator changes the organisation default. An unchanged default never overrides anyone.
 */
export function OrgDefaults({
  organisationId,
  theme,
  sidebar,
}: {
  organisationId: string
  theme: "light" | "dark" | "system"
  sidebar: "expanded" | "collapsed"
}) {
  const { setTheme } = useTheme()
  const { setOpen } = useSidebar()

  useEffect(() => {
    const key = `meptor-org-theme:${organisationId}`
    let seen: string | null = null
    try {
      seen = localStorage.getItem(key)
    } catch {}
    if (seen !== theme) {
      if (seen !== null || theme !== "light") setTheme(theme)
      try {
        localStorage.setItem(key, theme)
      } catch {}
    }
  }, [organisationId, theme, setTheme])

  // The shell always starts expanded (the open state is not restored), so the collapsed default applies on each load.
  useEffect(() => {
    if (sidebar === "collapsed") setOpen(false)
  }, [sidebar, setOpen])

  return null
}
