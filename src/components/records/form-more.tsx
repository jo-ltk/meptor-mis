"use client"

import { ChevronDownIcon } from "lucide-react"
import { useFillsToCheck, useFormValues } from "@/components/form/form-kit"
import { cn } from "@/lib/utils"

/**
 * Less used fields of a form, folded away. A native <details>: the fields stay in the form while folded, so they are
 * saved and checked as usual, and form-kit opens it when one of them needs correcting.
 */
export function FormMore({
  title,
  description,
  names,
  defaultOpen = false,
  children,
  className,
}: {
  title: string
  description: string
  /** Fields inside, to say how many are filled in while it is folded. */
  names: string[]
  defaultOpen?: boolean
  children: React.ReactNode
  className?: string
}) {
  const values = useFormValues()
  const filled = names.filter((n) => values[n]?.trim()).length
  const toCheck = useFillsToCheck(names)
  return (
    <details open={defaultOpen || undefined} className={cn("group/more rounded-xl border border-border bg-muted/30", className)}>
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-3.5 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/45 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-foreground">{title}</span>
          <span className="block text-body-sm text-muted-foreground">{description}</span>
        </span>
        {toCheck > 0 && (
          <span className="shrink-0 rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-medium text-warning group-open/more:hidden">
            Please check
          </span>
        )}
        {filled > 0 && (
          <span className="shrink-0 rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-primary">{filled} filled in</span>
        )}
        <ChevronDownIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open/more:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="grid gap-x-4 gap-y-3 px-4 pt-2 pb-4 sm:grid-cols-2">{children}</div>
    </details>
  )
}
