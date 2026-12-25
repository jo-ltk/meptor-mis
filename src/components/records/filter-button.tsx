"use client"

import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover"
import { SlidersHorizontalIcon } from "lucide-react"
import { POPUP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"
import { UrlSelect } from "./url-select"

type Filter = Omit<React.ComponentProps<typeof UrlSelect>, "className" | "label"> & {
  name: string
  /** What a screen reader hears for the dropdown. */
  label: string
}

/** Every filter of a list behind one button. The button counts the ones in use, so a narrowed list never looks complete. */
export function FilterButton({ filters }: { filters: Filter[] }) {
  const used = filters.filter((x) => x.value).length
  return (
    <Popover {...useOpen()}>
      <PopoverTrigger
        className={cn(
          buttonVariants({ variant: "outline", size: "lg" }),
          "max-sm:min-w-11 max-sm:px-3",
          used > 0 && "border-primary text-primary",
        )}
      >
        <SlidersHorizontalIcon />
        <span className="max-sm:sr-only">Filter</span>
        {used > 0 && (
          <span className="grid size-5 place-items-center rounded-full bg-primary text-xs text-primary-foreground tabular-nums">
            {used}
            <span className="sr-only"> in use</span>
          </span>
        )}
      </PopoverTrigger>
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
