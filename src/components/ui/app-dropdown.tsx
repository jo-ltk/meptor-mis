"use client"

import { CheckIcon, ChevronDownIcon } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { controlClass } from "@/components/ui/control"
import { cn } from "@/lib/utils"

/**
 * The app's one dropdown. `className` styles the closed control. In a form, give it a `name` and a `defaultValue`.
 * Never wrap it in a <label>: a press on an option would press the control again.
 */
export function AppDropdown({
  value,
  defaultValue,
  options,
  onChange,
  name,
  required,
  placeholder,
  disabled,
  className,
  ...trigger
}: {
  value?: string
  defaultValue?: string
  options: { value: string; label: string }[]
  onChange?: (value: string) => void
  name?: string
  required?: boolean
  placeholder?: string
  disabled?: boolean
  className?: string
  id?: string
  "aria-label": string
  "aria-invalid"?: boolean
}) {
  // "" is a real choice only when the list offers it; otherwise nothing is chosen yet.
  const chosen = (v?: string) => (v === "" && !options.some((o) => o.value === "") ? null : v)
  return (
    <Select
      items={options}
      value={chosen(value)}
      defaultValue={chosen(defaultValue)}
      // Only a real choice: a form that resets after saving must not clear what the page still holds.
      onValueChange={(v, { reason }) => reason !== "reset" && reason !== "restore" && onChange?.(v ?? "")}
      name={name}
      required={required}
      placeholder={placeholder}
      disabled={disabled}
    >
      <SelectTrigger
        {...trigger}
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
