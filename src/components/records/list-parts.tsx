"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { SearchIcon } from "lucide-react"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { useNavigationPending } from "@/components/navigation-progress"
import { Button } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { formatInt } from "@/lib/format"
import { cn } from "@/lib/utils"

/** The search box at the top of a list. */
export function ListSearch({ className, ...props }: React.ComponentProps<typeof LiveSearchInput>) {
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <LiveSearchInput {...props} className={cn(controlClass, "ps-10")} />
    </div>
  )
}

/** The end of a list that comes from the server in parts: how much is shown, and the next part (`?show=`). */
export function ShowMore({ shown, total, step }: { shown: number; total: number; step: number }) {
  const router = useRouter()
  const [loading, start] = useTransition()
  useNavigationPending(loading)
  if (shown >= total) return null
  function more() {
    const url = new URL(window.location.href)
    url.searchParams.set("show", String(shown + step))
    start(() => router.replace(`${url.pathname}${url.search}`, { scroll: false }))
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 border-t border-border p-4 text-body-sm text-muted-foreground">
      Showing {formatInt(shown)} of {formatInt(total)}
      <Button size="sm" variant="outline" aria-busy={loading || undefined} onClick={more}>
        Show {formatInt(Math.min(step, total - shown))} more
      </Button>
    </div>
  )
}
