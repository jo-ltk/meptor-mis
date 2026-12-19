"use client"

import { useEffect, useRef, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"

type Props = {
  className?: string
  placeholder?: string
  "aria-label": string
  defaultValue?: string
  /** URL search parameter to update (default "q"). */
  param?: string
  delay?: number
}

/**
 * Search box that updates the URL while typing (debounced), so server-rendered lists refresh without pressing Search.
 * Keeps every other query parameter (filters) and resets paging. It still submits normally inside a GET form.
 */
export function LiveSearchInput({ param = "q", delay = 300, defaultValue = "", ...props }: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  function onChange(value: string) {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const params = new URLSearchParams(window.location.search)
      const next = value.trim()
      if ((params.get(param) ?? "") === next) return
      if (next) params.set(param, next)
      else params.delete(param)
      params.delete("page")
      params.delete("lcursor")
      params.delete("cursor")
      if (next && param === "q") params.set("scope", "all")
      const qs = params.toString()
      startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }))
    }, delay)
  }

  return (
    <input
      {...props}
      type="search"
      name={param}
      autoComplete="off"
      defaultValue={defaultValue}
      aria-busy={pending || undefined}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  )
}
