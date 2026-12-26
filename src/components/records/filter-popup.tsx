"use client"

import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover"
import { POPUP } from "@/components/sdk/styles"
import type { Reached } from "@/components/ui/on-reach"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"
import type { Filter } from "./filter-button"
import { UrlSelect } from "./url-select"

/** The open side of FilterButton, loaded when the button is reached. */
export default function FilterPopup({ filters, trigger, startOpen }: Reached & { filters: Filter[] }) {
  return (
    <Popover {...useOpen(undefined, startOpen)}>
      <PopoverTrigger {...trigger} />
      <PopoverContent
        aria-label="Filter and sort"
        align="end"
        sideOffset={6}
        className={cn(POPUP, "z-40 grid w-72 max-w-[calc(100vw-1.5rem)] gap-3 rounded-2xl p-4")}
      >
        {filters.map(({ name, ...x }) => (
          <div key={x.param} className="grid gap-1.5">
            <span aria-hidden className="text-label font-medium">
              {name}
            </span>
            <UrlSelect {...x} />
          </div>
        ))}
      </PopoverContent>
    </Popover>
  )
}
