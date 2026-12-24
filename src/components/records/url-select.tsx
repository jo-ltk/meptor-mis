"use client"

import { useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useNavigationPending } from "@/components/navigation-progress"
import { cn } from "@/lib/utils"

/** A filter that lives in the URL. A new choice starts the list at its first page. */
export function UrlSelect({
  param,
  label,
  value,
  options,
  className,
}: {
  param: string
  label: string
  /** "" = the first option (nothing in the URL). */
  value: string
  options: { value: string; label: string }[]
  className?: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  useNavigationPending(pending)
  return (
    <select
      aria-label={label}
      aria-busy={pending || undefined}
      value={value}
      onChange={(e) => {
        const q = new URLSearchParams(window.location.search)
        for (const k of [...q.keys()]) if (/cursor$/i.test(k) || k === "lead") q.delete(k)
        if (e.target.value) q.set(param, e.target.value)
        else q.delete(param)
        const qs = q.toString()
        start(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }))
      }}
      className={cn(
        "h-11 min-w-0 cursor-pointer truncate rounded-lg border bg-card px-3 text-sm text-foreground transition-colors outline-none hover:border-input-hover focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 sm:h-10",
        value ? "border-primary font-medium" : "border-input",
        className,
      )}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
