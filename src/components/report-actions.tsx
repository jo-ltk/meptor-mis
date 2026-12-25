"use client"

import { useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  PrinterIcon,
} from "lucide-react"
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu"
import { useNavigationPending } from "@/components/navigation-progress"
import { Button, buttonVariants } from "@/components/ui/button"
import { DayInput, MonthInput } from "@/components/form/day-input"
import { Spinner } from "@/components/ui/spinner"
import { INPUT, MENU_ITEM, MENU_LABEL, POPUP } from "@/components/sdk/styles"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

/** Week / month navigator: previous · picker · next (pill controls; render as hero chips inside PageHero). */
export function PeriodStepper({
  param,
  value,
  prev,
  next,
  kind,
}: {
  param: string
  value: string
  prev: string
  next: string | null
  kind: "date" | "month"
}) {
  const router = useRouter()
  const pathname = usePathname()
  const sp = useSearchParams()
  const [pending, start] = useTransition()
  useNavigationPending(pending)
  const go = (v: string) => {
    const q = new URLSearchParams(sp.toString())
    q.set(param, v)
    start(() => router.push(`${pathname}?${q}`))
  }
  const unit = kind === "month" ? "month" : "week"
  const PeriodInput = kind === "month" ? MonthInput : DayInput
  return (
    <div className="flex max-w-full min-w-0 items-center gap-1.5" role="group" aria-label={`Choose ${unit}`}>
      <Button type="button" variant="outline" size="icon" aria-label={`Previous ${unit}`} onClick={() => go(prev)}>
        <ChevronLeftIcon />
      </Button>
      {/* Our own box, not the browser's: that one follows the computer's language (12/21/2026). */}
      <div className="w-[10.5rem] min-w-0 max-md:flex-1">
        <PeriodInput
          commitOnBlur
          className={cn(INPUT, "min-w-0 rounded-full ps-4 pe-10 tabular-nums")}
          value={value}
          onChange={(v) => v && go(v)}
          aria-label={kind === "month" ? "Month" : "Any date in the week"}
        />
      </div>
      <Button type="button" variant="outline" size="icon" aria-label={`Next ${unit}`} disabled={!next} onClick={() => next && go(next)}>
        <ChevronRightIcon />
      </Button>
      {pending && <Spinner className="text-muted-foreground motion-reduce:animate-none" />}
    </div>
  )
}

/** The page's ONE solid action: an Export menu (Excel · CSV · Print / PDF). Viewers without export rights get Print only. */
export function ExportButtons({ base, canExport }: { base: string; canExport: boolean }) {
  const menu = useOpen()
  if (!canExport)
    return (
      <Button type="button" size="lg" onClick={() => window.print()}>
        <PrinterIcon />
        Print / PDF
      </Button>
    )
  return (
    <Menu {...menu} modal={false} onAction={(value) => value === "print" && window.print()}>
      <MenuTrigger className={buttonVariants({ size: "lg" })}>
        <DownloadIcon aria-hidden />
        Export
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={6} className={cn(POPUP, "max-w-[calc(100vw-1rem)] min-w-52")}>
        <MenuGroup>
          <MenuGroupLabel className={MENU_LABEL}>Download this report</MenuGroupLabel>
          <MenuItem className={MENU_ITEM} render={<a href={`${base}&format=xlsx`} />}>
            <FileSpreadsheetIcon aria-hidden />
            Excel (.xlsx)
          </MenuItem>
          <MenuItem className={MENU_ITEM} render={<a href={`${base}&format=csv`} />}>
            <FileTextIcon aria-hidden />
            CSV
          </MenuItem>
        </MenuGroup>
        <MenuSeparator className="mx-1 my-1 h-px bg-border" />
        <MenuItem value="print" className={MENU_ITEM}>
          <PrinterIcon aria-hidden />
          Print / PDF
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
