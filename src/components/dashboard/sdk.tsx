"use client"

/**
 * Dashboard-only ui-sdk building blocks, styled with Meptor tokens (ui-sdk ships no styles and we do not
 * load @ui-sdk/core/web.css, which targets data-slot names that shadcn/ui also uses).
 */
import { ChevronDownIcon, InfoIcon } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip"
import { FOCUS, POPUP_MOTION } from "@/components/sdk/styles"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { buttonVariants } from "@/components/ui/button"
import { onReach } from "@/components/ui/on-reach"
import { cn } from "@/lib/utils"

/** Info button with a tap-to-open tooltip (works on touch screens), for a metric definition. */
export function MetricInfo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip toggleable delay={250}>
      <TooltipTrigger
        aria-label={`About ${label}`}
        className={cn(
          "relative -m-1 inline-flex size-6 items-center justify-center rounded-md text-muted-foreground/70 after:absolute after:-inset-x-1 after:-inset-y-2.5 transition-colors hover:bg-accent hover:text-foreground",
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

export type QuickAction = { href: string; title: string; icon: string }
export type QuickActionGroup = { label: string; items: QuickAction[] }

/** Compact currency picker for chart cards. Hidden when there is only one currency. */
export function CurrencySelect({
  options,
  label = "Currency",
  ...props
}: {
  value: string
  options: string[]
  onChange: (v: string) => void
  label?: string
}) {
  if (options.length < 2) return null
  return (
    <AppDropdown
      {...props}
      modal={false}
      aria-label={label}
      options={options.map((c) => ({ value: c, label: c }))}
      className="h-8 w-24 rounded-full border-border bg-card px-3 text-label sm:h-8"
    />
  )
}

const ActionsMenu = onReach<{ groups: QuickActionGroup[] }>(() => import("./quick-actions-menu").then((m) => m.default))

/** "Go to" menu. Items are pre-filtered by role on the server; pages re-check permissions. */
export function QuickActionsMenu({ groups }: { groups: QuickActionGroup[] }) {
  if (!groups.length) return null
  const face = (
    <>
      Go to
      <ChevronDownIcon aria-hidden className="size-4" />
    </>
  )
  return <ActionsMenu groups={groups} trigger={{ className: buttonVariants({ variant: "outline" }), children: face }} />
}

type Methodology = { items: { term: string; definition: React.ReactNode }[]; note?: React.ReactNode; description?: React.ReactNode }
const Definitions = onReach<Methodology>(() => import("./methodology-dialog").then((m) => m.default))

/** "How these figures work" – metric definitions in a dialog. */
export function MethodologyDialog(props: Methodology) {
  const face = (
    <>
      <InfoIcon aria-hidden className="size-3.5" />
      How these figures are calculated
    </>
  )
  const look =
    "inline-flex w-fit items-center gap-1 rounded-md text-caption font-medium text-primary underline-offset-4 hover:underline max-sm:min-h-11 max-sm:text-body-sm"
  return <Definitions {...props} trigger={{ "aria-haspopup": "dialog", className: cn(look, FOCUS), children: face }} />
}
