"use client"

import { useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, FileSpreadsheetIcon, FileTextIcon, PrinterIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useNavigationPending } from "@/components/navigation-progress"

/** Week / month navigator: previous · picker · next (pill controls; render as hero chips inside PageHero). */
export function PeriodStepper({ param, value, prev, next, kind }: { param: string; value: string; prev: string; next: string | null; kind: "date" | "month" }) {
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
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={`Choose ${unit}`}>
      <Button variant="outline" size="icon" aria-label={`Previous ${unit}`} onClick={() => go(prev)}>
        <ChevronLeftIcon />
      </Button>
      <Input
        type={kind}
        className="h-9 w-[10.5rem] rounded-full px-4 tabular-nums"
        value={value}
        onChange={(e) => e.target.value && go(e.target.value)}
        aria-label={kind === "month" ? "Month" : "Any date in the week"}
      />
      <Button variant="outline" size="icon" aria-label={`Next ${unit}`} disabled={!next} onClick={() => next && go(next)}>
        <ChevronRightIcon />
      </Button>
      {pending && <Spinner className="text-muted-foreground" />}
    </div>
  )
}

/** The page's ONE solid action: an Export menu (Excel · CSV · Print / PDF). Viewers without export rights get Print only. */
export function ExportButtons({ base, canExport }: { base: string; canExport: boolean }) {
  if (!canExport)
    return (
      <Button size="lg" onClick={() => window.print()}>
        <PrinterIcon />
        Print / PDF
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="lg" />}>
        <DownloadIcon />
        Export
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Download this report</DropdownMenuLabel>
          <DropdownMenuItem render={<a href={`${base}&format=xlsx`} />}>
            <FileSpreadsheetIcon />
            Excel (.xlsx)
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={`${base}&format=csv`} />}>
            <FileTextIcon />
            CSV
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => window.print()}>
          <PrinterIcon />
          Print / PDF
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
