"use client"

import { useState } from "react"
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react"
import { useAsyncOptions } from "@ui-sdk/react/async-options"
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
} from "@ui-sdk/react/combobox"
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { controlClass } from "@/components/ui/control"
import { useOpen } from "@/lib/use-open"
import { useReached } from "@/lib/use-reached"
import { cn } from "@/lib/utils"

export type DropdownOption = { value: string; label: string }
/** Finds options on the server, for a list too long to send with the page. */
export type DropdownSearch = (text: string) => Promise<DropdownOption[]>

type Props = {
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
  className?: string
  id?: string
  "aria-label"?: string
  "aria-invalid"?: boolean
}
type Reached = { startOpen?: boolean; autoFocus?: boolean }

/** Above this a dropdown gets a search box. */
const LONG = 20
/** Rows drawn at once in a searchable dropdown; typing brings up the others. */
const DRAWN = 50

const CLOSED = { type: "button", role: "combobox", "aria-haspopup": "listbox", "aria-expanded": false } as const
const TRIGGER = "flex cursor-pointer items-center justify-between gap-2 text-start data-open:border-ring"
// w-max!: the list is drawn inside its field, and a form field stretches everything in it.
const LIST =
  "w-max! max-h-[min(20rem,var(--available-height))] max-w-[calc(100vw-1.5rem)] min-w-(--anchor-width) overflow-y-auto overscroll-contain"
const ITEM = cn(MENU_ITEM, "justify-between max-sm:min-h-11 data-selected:font-medium")

/**
 * The app's one dropdown. `className` styles the closed control. In a form, give it a `name` and a `defaultValue`.
 * Never wrap it in a <label>: a press on an option would press the control again.
 */
export function AppDropdown(props: Props) {
  const { reached, button } = useReached()
  const long = isLong(props)
  // With a name it holds the form's value, so it must work from the start.
  if (!reached && props.name === undefined) {
    const { id, disabled, "aria-label": name, "aria-invalid": invalid } = props
    const label = props.options.find((o) => o.value === (props.value ?? props.defaultValue))?.label
    return (
      <button
        {...CLOSED}
        {...{ id, disabled, "aria-label": name, "aria-invalid": invalid }}
        {...button}
        data-slot={long ? "combobox-trigger" : "select-trigger"}
        className={cn(controlClass, TRIGGER, props.className)}
      >
        <span className={cn("truncate", long && !label && "text-muted-foreground")}>{label ?? props.placeholder}</span>
        <ChevronDownIcon aria-hidden className="size-4 shrink-0 opacity-60" />
      </button>
    )
  }
  const Dropdown = long ? SearchDropdown : ShortDropdown
  return <Dropdown {...props} startOpen={reached === "open"} autoFocus={reached === "focus"} />
}
export const isLong = ({ options, search }: Pick<Props, "options" | "search">) => !!search || options.length > LONG

function ShortDropdown({
  value,
  defaultValue,
  options,
  onChange,
  onClose,
  name,
  required,
  placeholder,
  disabled,
  className,
  startOpen,
  ...trigger
}: Props & Reached) {
  // "" is a real choice only when the list offers it; otherwise nothing is chosen yet.
  const chosen = (v?: string) => (v === "" && !options.some((o) => o.value === "") ? null : v)
  return (
    <Select
      items={[...options]}
      value={chosen(value)}
      defaultValue={chosen(defaultValue)}
      // Only a real choice: a form that resets after saving must not clear what the page still holds.
      onValueChange={(v, { reason }) => reason !== "reset" && reason !== "restore" && onChange?.(v ?? "")}
      name={name}
      required={required}
      placeholder={placeholder}
      disabled={disabled}
      {...useOpen((open) => !open && onClose?.(), startOpen)}
    >
      <SelectTrigger {...trigger} className={cn(controlClass, TRIGGER, className)}>
        <SelectValue className="truncate" />
        <ChevronDownIcon aria-hidden className="size-4 shrink-0 opacity-60" />
      </SelectTrigger>
      <SelectContent sideOffset={6} collisionPadding={12} className={cn(POPUP, LIST)}>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} className={ITEM}>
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

const NOTHING: DropdownSearch = async () => []

/** A long list: the same control, with a search box in its popup. */
export function SearchDropdown({
  value,
  defaultValue = "",
  options,
  search,
  onChange,
  onClose,
  name,
  required,
  placeholder,
  disabled,
  className,
  startOpen,
  ...trigger
}: Props & Reached) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null)
  const [query, setQuery] = useState("")
  const [own, setOwn] = useState(defaultValue)
  const [picked, setPicked] = useState<DropdownOption>()
  const found = useAsyncOptions<DropdownOption>((text) => (search ?? NOTHING)(text.trim()), { debounce: 250 })
  const text = query.trim().toLowerCase()
  const matching = search && text ? found.items : options.filter((o) => o.label.toLowerCase().includes(text))
  const chosen = value ?? own
  const label = [...options, ...(picked ? [picked] : [])].find((o) => o.value === chosen)?.label
  const status = search && text ? found.status : "idle"
  return (
    <Combobox
      value={chosen || null}
      onValueChange={(v, { reason }) => {
        // Only a real choice: not a form reset, nor the search box being emptied.
        if (reason !== "item-press") return
        const next = typeof v === "string" ? v : ""
        setPicked(matching.find((o) => o.value === next))
        setOwn(next)
        onChange?.(next)
      }}
      query={query}
      onQueryChange={(next) => {
        setQuery(next)
        if (search && next.trim()) found.setQuery(next)
      }}
      filter={false}
      status={status}
      itemToLabel={() => label ?? ""}
      autoHighlight
      name={name}
      required={required}
      disabled={disabled}
      {...useOpen((open) => (open ? setQuery("") : onClose?.()), startOpen)}
      onOpenChangeComplete={(open) => !open && button?.focus()}
    >
      <ComboboxTrigger {...trigger} ref={setButton} className={cn(controlClass, TRIGGER, className)}>
        <span className={cn("truncate", !label && "text-muted-foreground")}>{label ?? placeholder}</span>
        <ChevronDownIcon aria-hidden className="size-4 shrink-0 opacity-60" />
      </ComboboxTrigger>
      <ComboboxContent anchor={button} sideOffset={6} collisionPadding={12} className={cn(POPUP, LIST, "pt-0")}>
        <div className="sticky top-0 z-10 -mx-1 border-b border-border bg-popover p-1.5">
          <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
          <ComboboxInput autoFocus aria-label="Search this list" placeholder="Type to search…" className={cn(controlClass, "ps-9")} />
        </div>
        <ComboboxList className="pt-1">
          {matching.slice(0, DRAWN).map((o) => (
            <ComboboxItem key={o.value} value={o.value} label={o.label} className={ITEM}>
              {o.label}
              <ComboboxItemIndicator>
                <CheckIcon aria-hidden className="text-primary!" />
              </ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxList>
        <p role="status" className="px-2.5 py-1.5 text-caption text-muted-foreground empty:hidden">
          {status === "loading"
            ? "Searching…"
            : status === "error"
              ? "The search did not work. Type again to retry."
              : !matching.length
                ? "Nothing found. Try another word."
                : (search && !text) || matching.length > DRAWN
                  ? "Type to find more."
                  : null}
        </p>
      </ComboboxContent>
    </Combobox>
  )
}
