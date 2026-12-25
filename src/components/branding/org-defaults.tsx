"use client"

import { useEffect } from "react"
import { useTheme } from "next-themes"
import { useSidebar } from "@/components/ui/sidebar"
import { themeToApply } from "@/lib/theme-default"

/** The default this browser last took over from an organisation: a theme equal to it was not chosen by the person. */
const APPLIED_KEY = "meptor-org-theme-applied"

/**
 * Applies the organisation's preferred theme and sidebar state through the EXISTING next-themes / sidebar controls
 * (no second theme system). A user's own light/dark choice wins until an administrator changes the organisation default
 * (themeToApply); the default of another organisation is not such a choice.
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
    try {
      const next = themeToApply({
        stored: localStorage.getItem("theme"), // next-themes' own key: the one theme every switch in the app reads and writes
        applied: localStorage.getItem(APPLIED_KEY),
        seen: localStorage.getItem(key),
        theme,
      })
      if (next) {
        localStorage.setItem(APPLIED_KEY, next)
        setTheme(next)
      }
      localStorage.setItem(key, theme)
    } catch {
      // Storage is blocked: the default cannot be remembered, so it is left alone.
    }
  }, [organisationId, theme, setTheme])

  // The shell always starts expanded (the open state is not restored), so the collapsed default applies on each load.
  useEffect(() => {
    if (sidebar === "collapsed") setOpen(false)
  }, [sidebar, setOpen])

  return null
}
