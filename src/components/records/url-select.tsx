"use client"

import { useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useNavigationPending } from "@/components/navigation-progress"
import { AppDropdown, type DropdownSearch } from "@/components/ui/app-dropdown"
import { cn } from "@/lib/utils"

/** A filter that lives in the URL. A new choice starts the list at its first page. */
export function UrlSelect({
  param,
  label,
  value,
  options,
  search,
  className,
}: {
  param: string
  label: string
  /** "" = the first option (nothing in the URL). */
  value: string
  options: { value: string; label: string }[]
  search?: DropdownSearch
  className?: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  useNavigationPending(pending)
  return (
    <AppDropdown
      aria-label={label}
      value={value}
      options={options}
      search={search}
      onChange={(next) => {
        const q = new URLSearchParams(window.location.search)
        for (const k of [...q.keys()]) if (/cursor$/i.test(k) || k === "lead") q.delete(k)
        if (next) q.set(param, next)
        else q.delete(param)
        const qs = q.toString()
        start(() => router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false }))
      }}
      className={cn("rounded-full", value && "border-primary font-medium", className)}
    />
  )
}
