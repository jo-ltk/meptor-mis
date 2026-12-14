"use client"

import { useEffect } from "react"
import { toast } from "sonner"
import { celebrate, funEnabled } from "@/components/fun/fx"

/**
 * When income reaches its target, cheer once per period and browser: a big burst and a short toast.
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
      if (funEnabled()) {
        celebrate(window.innerWidth * 0.3, window.innerHeight * 0.35, true)
        window.setTimeout(() => celebrate(window.innerWidth * 0.7, window.innerHeight * 0.3, true), 220)
      }
    }, 700)
    return () => window.clearTimeout(t)
  }, [periodKey, currency])
  return null
}
