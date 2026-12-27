"use client"

import { useState, useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { CalendarIcon } from "lucide-react"
import type { DateRange } from "react-day-picker"
import { calendarCode, DayCalendar } from "@/components/form/day-input"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { useNavigationPending } from "@/components/navigation-progress"
import { formatDate, type Range } from "@/lib/dates"
import { whenLoaded } from "@/lib/on-demand"
import { PRESETS, type Preset } from "@/lib/period"
import { useOpen } from "@/lib/use-open"

function toISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
function fromISO(s: string) {
  const [y, m, d] = s.split("-").map(Number)
  return new Date(y, m - 1, d)
}

export function PeriodFilter({ preset, range, weekStartsOn = 1 }: { preset: Preset; range: Range; weekStartsOn?: number }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [pending, start] = useTransition()
  useNavigationPending(pending)
  const calendar = useOpen()
  const [draft, setDraft] = useState<DateRange | undefined>({ from: fromISO(range.from), to: fromISO(range.to) })

  function go(next: Record<string, string | null>) {
    const q = new URLSearchParams(params.toString())
    // A new period is a new filtered list: a paging cursor from the old period points into rows that may
    // no longer match, which showed an empty page with a wrong "Showing …" label. Start at page one.
    for (const k of [...q.keys()]) if (k === "page" || /cursor$/i.test(k)) q.delete(k)
    for (const [k, v] of Object.entries(next)) {
      if (v === null) q.delete(k)
      else q.set(k, v)
    }
    start(() => router.push(`${pathname}?${q.toString()}`, { scroll: false }))
  }

  const show = (open: boolean) => (open ? whenLoaded(calendarCode, () => calendar.onOpenChange(true)) : calendar.onOpenChange(false))

  return (
    <div className="flex flex-wrap items-center gap-2">
      <AppDropdown
        aria-label="Reporting period"
        value={preset}
        options={PRESETS}
        onChange={(v) => (v === "custom" ? show(true) : go({ period: v, from: null, to: null }))}
        className="h-9 w-[210px] rounded-full bg-card text-sm sm:h-9"
      />
      <Popover open={calendar.open} onOpenChange={show}>
        <PopoverTrigger
          onPointerEnter={() => void calendarCode.load().catch(() => {})}
          onFocus={() => void calendarCode.load().catch(() => {})}
          render={<Button variant="outline" className="justify-start font-normal" />}
        >
          <CalendarIcon />
          <span>
            {formatDate(range.from)} – {formatDate(range.to)}
          </span>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end">
          <DayCalendar
            mode="range"
            numberOfMonths={2}
            weekStartsOn={(weekStartsOn % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6}
            defaultMonth={draft?.from}
            selected={draft}
            onSelect={setDraft}
            captionLayout="dropdown"
          />
          <div className="flex items-center justify-end gap-2 border-t p-3">
            <Button variant="ghost" size="sm" onClick={() => calendar.onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!draft?.from || !draft?.to}
              onClick={() => {
                if (!draft?.from || !draft?.to) return
                calendar.onOpenChange(false)
                go({ period: "custom", from: toISO(draft.from), to: toISO(draft.to) })
              }}
            >
              Apply
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {pending && <Spinner className="text-muted-foreground" />}
    </div>
  )
}
