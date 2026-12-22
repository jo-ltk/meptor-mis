"use client"

import { useEffect, useRef, useState } from "react"
import { CalendarIcon } from "lucide-react"
import { controlClass } from "@/components/ui/control"
import { showTypedDay, typedDay } from "@/lib/dates"
import { cn } from "@/lib/utils"

/**
 * A date box that always reads dd/mm/yyyy. A native date input follows the browser's language instead, so a browser set to US
 * English showed 12/01/2026 for 1 December. For forms outside the form kit (which has DateField): works in any popup, with
 * `value`/`onChange` or with `name`/`defaultValue`; the value is always ISO. An unfinished date is an empty value, and is refused by the
 * browser's own form check.
 */
export function DayInput({
  name,
  value,
  defaultValue = "",
  onChange,
  onBlur,
  min,
  max,
  className,
  ...input
}: {
  name?: string
  value?: string
  defaultValue?: string
  onChange?: (iso: string) => void
  onBlur?: () => void
  min?: string
  max?: string
  required?: boolean
  id?: string
  className?: string
  "aria-label"?: string
  "aria-invalid"?: boolean
}) {
  const [own, setOwn] = useState(defaultValue)
  const iso = value ?? own
  const [text, setText] = useState(showTypedDay(iso))
  // The value the text on screen stands for: a value set from outside (reset, another record) replaces the text, one typed here does not.
  const [shownFor, setShownFor] = useState(iso)
  if (iso !== shownFor) {
    setShownFor(iso)
    setText(showTypedDay(iso))
  }
  const box = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  const typed = typedDay(text)
  const problem = !text.trim()
    ? ""
    : !typed
      ? "Enter a complete date, like 15/12/2026."
      : max && typed > max
        ? `Choose a date up to ${showTypedDay(max)}.`
        : min && typed < min
          ? `Choose a date from ${showTypedDay(min)}.`
          : ""
  useEffect(() => box.current?.setCustomValidity(problem), [problem])

  const change = (nextText: string) => {
    const day = typedDay(nextText)
    const next = day && !(max && day > max) && !(min && day < min) ? day : ""
    setText(nextText)
    setShownFor(next)
    setOwn(next)
    if (next !== iso) onChange?.(next)
  }

  return (
    <span className="relative block">
      <input
        {...input}
        ref={box}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="dd/mm/yyyy"
        value={text}
        onChange={(e) => change(e.target.value)}
        onBlur={() => {
          if (typed) setText(showTypedDay(typed))
          onBlur?.()
        }}
        className={cn(controlClass, "w-full pe-10 tabular-nums", className)}
      />
      {/* Carries the ISO value into the form, and opens the browser's calendar. Never seen or focused itself. */}
      <input
        ref={picker}
        type="date"
        name={name}
        value={iso}
        min={min}
        max={max}
        onChange={(e) => change(showTypedDay(e.target.value))}
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute end-0 bottom-0 h-0 w-10 opacity-0"
      />
      <button
        type="button"
        aria-label="Choose from a calendar"
        onClick={() => picker.current?.showPicker?.()}
        className="absolute end-1 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CalendarIcon aria-hidden className="size-4" />
      </button>
    </span>
  )
}
