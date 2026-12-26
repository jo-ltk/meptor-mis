"use client"

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command"
import type { Reached } from "@/components/ui/on-reach"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatInt } from "@/lib/format"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"
import type { Facet } from "./filter-toolbar"

/** The open side of FacetFilter, loaded when its button is reached. */
export default function FacetPopup({ title, options, selected, onChange, trigger, startOpen }: Reached & Facet) {
  const set = new Set(selected)
  const isMobile = useIsMobile()
  return (
    <Popover {...useOpen(undefined, startOpen)}>
      <PopoverTrigger {...trigger} />
      {/* On a phone the search box would bring up the keyboard over the list. */}
      <PopoverContent className="w-64 p-0" align="start" initialFocus={isMobile ? "content" : "auto"}>
        <Command>
          {options.length > 7 && <CommandInput placeholder={`Search ${title.toLowerCase()}…`} />}
          <CommandList>
            <CommandEmpty>No matches.</CommandEmpty>
            <CommandGroup>
              {options.map((o) => {
                const checked = set.has(o.value)
                return (
                  <CommandItem
                    key={o.value}
                    value={`${o.label} ${o.value}`}
                    aria-checked={checked}
                    onSelect={() => {
                      const next = new Set(set)
                      if (checked) next.delete(o.value)
                      else next.add(o.value)
                      onChange([...next])
                    }}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input",
                        checked && "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {checked && <span className="size-1.5 rounded-[1px] bg-current" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {o.count !== undefined && <span className="text-caption text-muted-foreground tabular-nums">{formatInt(o.count)}</span>}
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {selected.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem onSelect={() => onChange([])} className="justify-center">
                    Clear {title.toLowerCase()}
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
