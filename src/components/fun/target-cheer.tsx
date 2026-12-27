"use client"

import { useEffect } from "react"
import { toast } from "sonner"
import { cheer } from "@/components/fun/cheer"

/**
 * When income reaches its target, cheer once per period and browser: a short burst and a toast.
 * `periodKey` identifies the period (e.g. "2026-12-01_2026-12-31"), so the next period can cheer again.
 */
export function TargetCheer({ periodKey, currency }: { periodKey: string; currency: string }) {
  useEffect(() => {
    const key = `meptor.cheer.target.${periodKey}.${currency}`
    try {
      if (window.localStorage.getItem(key)) return
    } catch {
      return
    }
    const t = window.setTimeout(() => {
      window.localStorage.setItem(key, "1")
      toast.success("Target hit! 🎉", { description: "Great work, team." })
      cheer("balloons")
    }, 700)
    return () => window.clearTimeout(t)
  }, [periodKey, currency])
  return null
}
