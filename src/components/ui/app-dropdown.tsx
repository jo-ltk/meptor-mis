"use client"

import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { controlClass } from "@/components/ui/control"
import { cn } from "@/lib/utils"

/** The app's one dropdown. `className` styles the closed control. */
export function AppDropdown({
  value,
  options,
  onChange,
  placeholder,
  disabled,
  className,
  "aria-label": label,
}: {
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  "aria-label": string
}) {
  return (
    <Select items={options} value={value} onValueChange={(v) => onChange(v ?? "")} placeholder={placeholder} disabled={disabled}>
      <SelectTrigger
        aria-label={label}
        className={cn(controlClass, "flex cursor-pointer items-center justify-between gap-2 data-open:border-ring", className)}
      >
        <SelectValue className="truncate" />
        <ChevronDownIcon aria-hidden className="size-4 shrink-0 opacity-60" />
      </SelectTrigger>
      <SelectContent
        sideOffset={6}
        collisionPadding={12}
        className={cn(
          POPUP,
          "max-h-[min(20rem,var(--available-height))] max-w-[calc(100vw-1.5rem)] min-w-(--anchor-width) overflow-y-auto overscroll-contain",
        )}
      >
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} className={cn(MENU_ITEM, "justify-between max-sm:min-h-11 data-selected:font-medium")}>
            <SelectItemText>{o.label}</SelectItemText>
            <SelectItemIndicator>
              <CheckIcon aria-hidden className="text-primary!" />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
