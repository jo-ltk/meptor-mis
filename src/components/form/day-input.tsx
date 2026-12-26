"use client"

import { useEffect, useRef, useState, type ComponentProps } from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { PickerButton } from "@/components/form/picker-button"
import { Button } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { formatDate, MONTHS_LONG, showTypedDay, showTypedMonth, today, typedDay, typedMonth, type ISODate } from "@/lib/dates"
import { onDemand } from "@/lib/on-demand"
import { cn } from "@/lib/utils"

/** The calendar with its library, loaded when somebody reaches for a date button. */
export const calendarCode = onDemand(() => import("@/components/ui/calendar").then((m) => m.Calendar))

type BoxProps = {
  name?: string
  value?: string
  defaultValue?: string
  onChange?: (iso: string) => void
  onBlur?: () => void
  min?: string
  max?: string
  required?: boolean
  disabled?: boolean
  id?: string
  className?: string
  /** Report a typed value only when the box is left or Enter is pressed: for boxes that open another page. */
  commitOnBlur?: boolean
  "aria-label"?: string
  "aria-invalid"?: boolean
}

type Kind = {
  placeholder: string
  read: (text: string) => string | null
  show: (iso: string) => string
  /** For messages: "15/12/2026". */
  example: string
  noun: string
}

const DAY: Kind = { placeholder: "dd/mm/yyyy", read: typedDay, show: showTypedDay, example: "15/12/2026", noun: "date" }
const MONTH: Kind = { placeholder: "mm/yyyy", read: typedMonth, show: showTypedMonth, example: "12/2026", noun: "month" }

/** What is wrong with the typed text, "" when nothing is. */
export function typedProblem(text: string, kind: "day" | "month", min?: string, max?: string): string {
  const k = kind === "day" ? DAY : MONTH
  if (!text.trim()) return ""
  const typed = k.read(text)
  if (!typed) return `Enter a complete ${k.noun}, like ${k.example}.`
  if (max && typed > max) return `Choose a ${k.noun} up to ${k.show(max)}.`
  if (min && typed < min) return `Choose a ${k.noun} from ${k.show(min)}.`
  return ""
}

const asDate = (iso: ISODate) => {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(y, m - 1, d)
}
const asIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`

/**
 * A date box that always reads dd/mm/yyyy, with its own calendar. The browser's date input is not used anywhere, not even hidden: it
 * follows the computer's language, so a browser set to US English showed 12/01/2026 for 1 December. For forms outside the form kit
 * (which has DateField): works in any popup, with `value`/`onChange` or with `name`/`defaultValue`; the value is always ISO. An
 * unfinished date is an empty value, and is refused by the browser's own form check.
 */
export function DayInput(props: BoxProps) {
  return (
    <TypedBox {...props} kind="day">
      {(iso, pick) => (
        <DayCalendar
          mode="single"
          weekStartsOn={1}
          captionLayout="dropdown"
          startMonth={new Date(2000, 0, 1)}
          selected={iso ? asDate(iso) : undefined}
          defaultMonth={asDate(iso || props.max || today())}
          disabled={[...(props.min ? [{ before: asDate(props.min) }] : []), ...(props.max ? [{ after: asDate(props.max) }] : [])]}
          // Pressing the chosen day again keeps it (the calendar would clear it).
          onSelect={(d, pressed) => pick(asIso(d ?? pressed))}
          labels={{ labelDayButton: (d) => formatDate(asIso(d)) }}
          className="bg-transparent"
        />
      )}
    </TypedBox>
  )
}

export function DayCalendar(props: ComponentProps<NonNullable<typeof calendarCode.now>>) {
  const Calendar = calendarCode.now
  return Calendar && <Calendar {...props} />
}

/** The same box for a whole month: reads mm/yyyy, the value is YYYY-MM. */
export function MonthInput(props: BoxProps) {
  return (
    <TypedBox {...props} kind="month">
      {(month, pick) => <MonthGrid month={month} min={props.min} max={props.max} pick={pick} />}
    </TypedBox>
  )
}

function MonthGrid({ month, min, max, pick }: { month: string; min?: string; max?: string; pick: (month: string) => void }) {
  const shown = month || max || today().slice(0, 7)
  const [year, setYear] = useState(Number(shown.slice(0, 4)))
  return (
    <div className="grid w-60 gap-2 p-2">
      <div className="flex items-center justify-between">
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Previous year" onClick={() => setYear(year - 1)}>
          <ChevronLeftIcon />
        </Button>
        <span aria-live="polite" className="text-sm font-medium tabular-nums">
          {year}
        </span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Next year" onClick={() => setYear(year + 1)}>
          <ChevronRightIcon />
        </Button>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {MONTHS_LONG.map((name, i) => {
          const value = `${year}-${String(i + 1).padStart(2, "0")}`
          return (
            <Button
              key={name}
              type="button"
              size="sm"
              variant={value === month ? "default" : "ghost"}
              aria-label={`${name} ${year}`}
              aria-pressed={value === month}
              data-autofocus={value === shown ? "" : undefined}
              disabled={(!!min && value < min) || (!!max && value > max)}
              onClick={() => pick(value)}
            >
              {name.slice(0, 3)}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

function TypedBox({
  kind,
  children,
  name,
  value,
  defaultValue = "",
  onChange,
  onBlur,
  min,
  max,
  disabled,
  commitOnBlur = false,
  className,
  ...input
}: BoxProps & { kind: "day" | "month"; children: (iso: string, pick: (iso: string) => void) => React.ReactNode }) {
  const k = kind === "day" ? DAY : MONTH
  const [own, setOwn] = useState(defaultValue)
  const iso = value ?? own
  const [text, setText] = useState(k.show(iso))
  // The value the text on screen stands for: a value set from outside (reset, another record) replaces the text, one typed here does not.
  const [shownFor, setShownFor] = useState(iso)
  if (iso !== shownFor) {
    setShownFor(iso)
    setText(k.show(iso))
  }
  const box = useRef<HTMLInputElement>(null)
  const problem = typedProblem(text, kind, min, max)
  useEffect(() => box.current?.setCustomValidity(problem), [problem])

  const report = (next: string) => {
    if (!commitOnBlur) setShownFor(next)
    setOwn(next)
    if (next !== iso) onChange?.(next)
  }
  const type = (nextText: string) => {
    setText(nextText)
    if (!commitOnBlur) report(typedProblem(nextText, kind, min, max) ? "" : (k.read(nextText) ?? ""))
  }
  const leave = () => {
    const typed = problem ? null : k.read(text)
    if (typed) setText(k.show(typed))
    if (!commitOnBlur) return
    if (typed) report(typed)
    else setText(k.show(iso))
  }

  return (
    <span className="relative block min-w-0">
      <input
        {...input}
        ref={box}
        type="text"
        inputMode={kind === "day" ? "numeric" : "text"}
        autoComplete="off"
        placeholder={k.placeholder}
        disabled={disabled}
        value={text}
        onChange={(e) => type(e.target.value)}
        onBlur={() => {
          leave()
          onBlur?.()
        }}
        onKeyDown={(e) => {
          if (commitOnBlur && e.key === "Enter") {
            e.preventDefault()
            leave()
          }
        }}
        className={cn(controlClass, "w-full pe-10 tabular-nums", className)}
      />
      {name && <input type="hidden" name={name} value={iso} disabled={disabled} />}
      <PickerButton
        label={kind === "day" ? "Choose from a calendar" : "Choose a month"}
        popupLabel={kind === "day" ? "Choose a date" : "Choose a month"}
        anchor={box}
        disabled={disabled}
        code={kind === "day" ? calendarCode : undefined}
      >
        {(close) =>
          children(iso, (picked) => {
            setText(k.show(picked))
            report(picked)
            close()
          })
        }
      </PickerButton>
    </span>
  )
}
