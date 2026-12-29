"use client"

import { lazy, Suspense, useState } from "react"
import { ChevronDownIcon } from "lucide-react"
import { controlClass } from "@/components/ui/control"
import { onDemand } from "@/lib/on-demand"
import { useReached } from "@/lib/use-reached"
import { cn } from "@/lib/utils"

/** `className` colours one option of a short list. */
export type DropdownOption = { value: string; label: string; className?: string }
/** Finds options on the server, for a list too long to send with the page. */
export type DropdownSearch = (text: string) => Promise<DropdownOption[]>

export type DropdownProps = {
  value?: string
  defaultValue?: string
  options: readonly DropdownOption[]
  /** `options` are then only the first ones, shown until somebody types. */
  search?: DropdownSearch
  onChange?: (value: string) => void
  onClose?: () => void
  name?: string
  required?: boolean
  placeholder?: string
  disabled?: boolean
  /** false: a press outside closes the list and also reaches what it was aimed at. */
  modal?: false
  className?: string
  id?: string
  "aria-label"?: string
  "aria-invalid"?: boolean
}
/** Above this a dropdown gets a search box. */
const LONG = 20
const code = onDemand(() => import("./dropdown-list"), true)
// For a form's dropdown, which is there from the start.
const FORM = {
  ShortDropdown: lazy(() => import("./dropdown-list").then((m) => ({ default: m.ShortDropdown }))),
  SearchDropdown: lazy(() => import("./dropdown-list").then((m) => ({ default: m.SearchDropdown }))),
}

const CLOSED = { type: "button", role: "combobox", "aria-haspopup": "listbox", "aria-expanded": false } as const
export const TRIGGER = "flex cursor-pointer items-center justify-between gap-2 text-start data-open:border-ring"
/**
 * The app's one dropdown. `className` styles the closed control. In a form, give it a `name` and a `defaultValue`.
 * Never wrap it in a <label>: a press on an option would press the control again.
 */
export function AppDropdown(props: DropdownProps) {
  const { reached, button } = useReached(code)
  // Chosen once: another component in its place would forget what was picked in the form.
  const [form] = useState(() => code.now ?? FORM)
  const long = isLong(props)
  const { id, disabled, name, value = props.defaultValue, "aria-label": label, "aria-invalid": invalid } = props
  const chosen = props.options.find((o) => o.value === value)?.label
  const closed = (
    <button
      {...CLOSED}
      {...{ id, disabled, "aria-label": label, "aria-invalid": invalid }}
      {...button}
      data-slot={long ? "combobox-trigger" : "select-trigger"}
      className={cn(controlClass, TRIGGER, props.className)}
    >
      <span className={cn("truncate", long && !chosen && "text-muted-foreground")}>{chosen ?? props.placeholder}</span>
      <ChevronDownIcon aria-hidden className="size-4 shrink-0 opacity-60" />
    </button>
  )
  // With a name it holds the form's value, so it must work from the start.
  if (!reached && name === undefined) return closed
  const Dropdown = ((name === undefined && code.now) || form)[long ? "SearchDropdown" : "ShortDropdown"]
  return (
    <Suspense
      fallback={
        <>
          {closed}
          {name !== undefined && <textarea hidden readOnly name={name} value={value} disabled={disabled} />}
        </>
      }
    >
      <Dropdown {...props} startOpen={reached === "open"} autoFocus={reached === "focus" || reached === "open"} />
    </Suspense>
  )
}

export const isLong = ({ options, search }: Pick<DropdownProps, "options" | "search">) => !!search || options.length > LONG
