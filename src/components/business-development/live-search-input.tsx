"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Input } from "@ui-sdk/react/input"

type Props = {
  className?: string
  placeholder?: string
  "aria-label": string
  defaultValue?: string
  /** URL search parameter to update (default "q"). */
  param?: string
  delay?: number
  /** Every keystroke, before the debounced URL update (e.g. to narrow rows already on screen at once). */
  onTyping?: (value: string) => void
}

/**
 * Search box that filters live while typing (debounced, no Enter/Search button needed): it updates the URL
 * query, so the server-rendered list refreshes in place. Keeps every other query parameter (filters) and
 * resets paging. It still submits normally inside a GET form (the no-JS fallback).
 *
 * Controlled, because the query can also change from outside (navbar search, Back button, a status tab
 * link): the box adopts that value instead of showing stale text while the list is filtered by something
 * else. The echo of our own debounced update is ignored, so typing never loses focus or characters while
 * the page re-renders behind it.
 */
export function LiveSearchInput({ param = "q", delay = 300, defaultValue = "", onTyping, ...props }: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const [value, setValue] = useState(defaultValue)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Last query this box itself pushed to the URL; a defaultValue matching it is our own echo, not a new search.
  const [pushed, setPushed] = useState(defaultValue.trim())
  const [seenDefault, setSeenDefault] = useState(defaultValue)
  if (defaultValue !== seenDefault) {
    setSeenDefault(defaultValue)
    if (defaultValue.trim() !== pushed) {
      setPushed(defaultValue.trim())
      setValue(defaultValue)
    }
  }

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  function onChange(next: string) {
    setValue(next)
    onTyping?.(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const params = new URLSearchParams(window.location.search)
      const query = next.trim()
      if ((params.get(param) ?? "") === query) return
      setPushed(query)
      if (query) params.set(param, query)
      else params.delete(param)
      params.delete("page")
      params.delete("lcursor")
      params.delete("cursor")
      if (query && param === "q") params.set("scope", "all")
      const qs = params.toString()
      startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }))
    }, delay)
  }

  return (
    <Input
      {...props}
      type="search"
      name={param}
      autoComplete="off"
      value={value}
      aria-busy={pending || undefined}
      data-pending={pending || undefined}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  )
}
