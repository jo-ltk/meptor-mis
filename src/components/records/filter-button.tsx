"use client"

import { SlidersHorizontalIcon } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { onReach } from "@/components/ui/on-reach"
import { cn } from "@/lib/utils"
import type { UrlSelect } from "./url-select"

export type Filter = Omit<React.ComponentProps<typeof UrlSelect>, "className" | "label"> & {
  name: string
  /** What a screen reader hears for the dropdown. */
  label: string
}

const Popup = onReach<{ filters: Filter[] }>(() => import("./filter-popup").then((m) => m.default))

/** Every filter of a list behind one button. The button counts the ones in use, so a narrowed list never looks complete. */
export function FilterButton({ filters }: { filters: Filter[] }) {
  const used = filters.filter((x) => x.value).length
  return (
    <Popup
      filters={filters}
      trigger={{
        "aria-haspopup": "dialog",
        className: cn(
          buttonVariants({ variant: "outline", size: "lg" }),
          "max-sm:min-w-11 max-sm:px-3",
          used > 0 && "border-primary text-primary",
        ),
        children: (
          <>
            <SlidersHorizontalIcon />
            <span className="max-sm:sr-only">Filters</span>
            {used > 0 && (
              <span className="grid size-5 place-items-center rounded-full bg-primary text-xs text-primary-foreground tabular-nums">
                {used}
                <span className="sr-only"> in use</span>
              </span>
            )}
          </>
        ),
      }}
    />
  )
}
