"use client"

/**
 * Dashboard-only ui-sdk building blocks, styled with Meptor tokens (ui-sdk ships no styles and we do not
 * load @ui-sdk/core/web.css, which targets data-slot names that shadcn/ui also uses).
 */
import Link from "next/link"
import {
  BriefcaseBusinessIcon,
  CalendarDaysIcon,
  ChartColumnIcon,
  CheckIcon,
  ChevronDownIcon,
  FileDownIcon,
  FileSpreadsheetIcon,
  HandshakeIcon,
  HistoryIcon,
  InfoIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu"
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { ICONS as NAV_ICONS } from "@/components/app-sidebar"
import { cn } from "@/lib/utils"

const POPUP_MOTION =
  "origin-(--transform-origin) transition-[opacity,scale] duration-150 data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:transition-none"

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

/** Info button with a tap-to-open tooltip (works on touch screens), for a metric definition. */
export function MetricInfo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip toggleable delay={250}>
      <TooltipTrigger
        aria-label={`About ${label}`}
        className={cn(
          "-m-1 inline-flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
          FOCUS,
        )}
      >
        <InfoIcon aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={6}
        className={cn("z-50 max-w-[260px] rounded-md bg-popover px-3 py-2 text-caption text-popover-foreground shadow-pop", POPUP_MOTION)}
      >
        {children}
      </TooltipContent>
    </Tooltip>
  )
}

/** Compact currency picker for chart cards. Hidden when there is only one currency. */
export function CurrencySelect({
  value,
  options,
  onChange,
  label = "Currency",
}: {
  value: string
  options: string[]
  onChange: (v: string) => void
  label?: string
}) {
  if (options.length < 2) return null
  return (
    <Select modal={false} value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          "inline-flex h-8 min-w-24 items-center justify-between gap-2 rounded-full border border-border bg-card px-3 text-label text-foreground transition-colors hover:bg-accent data-open:bg-accent",
          FOCUS,
        )}
      >
        <SelectValue />
        <ChevronDownIcon aria-hidden className="size-3.5 text-muted-foreground" />
      </SelectTrigger>
      <SelectContent
        className={cn(
          "z-50 m-0 min-w-(--anchor-width) rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-pop",
          POPUP_MOTION,
        )}
      >
        {options.map((c) => (
          <SelectItem
            key={c}
            value={c}
            className="flex cursor-default items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-sm outline-none select-none data-highlighted:bg-accent"
          >
            <SelectItemText>{c}</SelectItemText>
            <SelectItemIndicator>
              <CheckIcon aria-hidden className="size-3.5 text-primary" />
            </SelectItemIndicator>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const ICONS: Record<string, LucideIcon> = {
  "calendar-days": CalendarDaysIcon,
  "chart-column": ChartColumnIcon,
  users: UsersIcon,
  "briefcase-business": BriefcaseBusinessIcon,
  handshake: HandshakeIcon,
  wallet: WalletIcon,
  "file-spreadsheet": FileSpreadsheetIcon,
  history: HistoryIcon,
  "file-down": FileDownIcon,
}

export type QuickAction = { href: string; title: string; icon: string }
export type QuickActionGroup = { label: string; items: QuickAction[] }

/** "Go to" menu in the dark hero. Items are pre-filtered by role on the server; pages re-check permissions. */
export function QuickActionsMenu({ groups }: { groups: QuickActionGroup[] }) {
  if (!groups.length) return null
  return (
    // Non-modal: an outside press closes the menu AND reaches what it was aimed at (no swallowed first click).
    <Menu modal={false}>
      <MenuTrigger
        className={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-full bg-hero-foreground px-4 text-label text-hero transition-opacity hover:opacity-90 data-open:opacity-90",
          "outline-none focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-hero",
        )}
      >
        Go to
        <ChevronDownIcon aria-hidden className="size-4" />
      </MenuTrigger>
      <MenuContent
        align="end"
        sideOffset={6}
        collisionPadding={12}
        className={cn(
          "z-50 m-0 max-h-(--available-height) w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-xl border border-hero-line bg-hero p-1.5 text-hero-foreground shadow-pop",
          POPUP_MOTION,
        )}
      >
        {groups.map((g, gi) => (
          <MenuGroup key={g.label}>
            {gi > 0 && <MenuSeparator className="mx-1 my-1.5 h-px bg-hero-line" />}
            <MenuGroupLabel className="px-2.5 pt-1.5 pb-1 text-overline text-hero-muted uppercase">{g.label}</MenuGroupLabel>
            {g.items.map((item) => {
              const Icon = ICONS[item.icon] ?? NAV_ICONS[item.icon]
              return (
                <MenuItem
                  key={item.href}
                  render={<Link href={item.href} prefetch={false} />}
                  className="flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-hero-foreground outline-none select-none data-highlighted:bg-hero-chip"
                >
                  {Icon && (
                    <MenuItemIcon className="text-hero-muted">
                      <Icon className="size-4" />
                    </MenuItemIcon>
                  )}
                  {item.title}
                </MenuItem>
              )
            })}
          </MenuGroup>
        ))}
      </MenuContent>
    </Menu>
  )
}

/** "How these figures work" – metric definitions in a dialog. */
export function MethodologyDialog({
  items,
  note,
  description = "Every figure on the dashboard is computed from your imported CRM and income data for the selected period.",
}: {
  items: { term: string; definition: React.ReactNode }[]
  note?: React.ReactNode
  description?: React.ReactNode
}) {
  return (
    <Dialog>
      <DialogTrigger
        className={cn(
          "inline-flex items-center gap-1 rounded-md text-caption font-medium text-primary underline-offset-4 hover:underline",
          FOCUS,
        )}
      >
        <InfoIcon aria-hidden className="size-3.5" />
        How these figures are calculated
      </DialogTrigger>
      <DialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
      <DialogContent
        className={cn(
          "fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[min(640px,calc(100dvh-2rem))] w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop",
          "transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none",
        )}
      >
        <div className="border-b border-border px-6 pt-5 pb-4">
          <DialogTitle className="text-section-title">How these figures are calculated</DialogTitle>
          <DialogDescription className="mt-1 text-body-sm text-muted-foreground">{description}</DialogDescription>
        </div>
        <dl className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {items.map((i) => (
            <div key={i.term}>
              <dt className="text-label text-foreground">{i.term}</dt>
              <dd className="mt-0.5 text-body-sm text-muted-foreground">{i.definition}</dd>
            </div>
          ))}
          {note && <div className="rounded-lg bg-muted p-3 text-body-sm text-muted-foreground">{note}</div>}
        </dl>
        <div className="flex justify-end border-t border-border px-6 py-4">
          <DialogClose
            className={cn(
              "inline-flex h-9 items-center rounded-full bg-primary px-4 text-label text-primary-foreground transition-colors hover:bg-primary-strong",
              FOCUS,
            )}
          >
            Close
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}
