"use client"

import { ChevronDownIcon, MoreHorizontalIcon, type LucideIcon } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { onReach } from "@/components/ui/on-reach"
import { cn } from "@/lib/utils"

/** What it says, its icon, and what it does or the page it opens. A "file" is downloaded; "danger" is shown in red. */
export type MenuAction = [label: React.ReactNode, icon: LucideIcon | null, run: string | (() => void), extra?: "file" | "danger"]

export const Actions = onReach<{ actions: MenuAction[] }>(() => import("./opened-menu").then((m) => m.default))

/** The "⋯" after a row of tabs: the ones that did not fit (`foldTabs`). */
export function OtherTabs({ tabs, className }: { tabs: { label: React.ReactNode; href: string }[]; className?: string }) {
  if (!tabs.length) return null
  return (
    <Actions
      actions={tabs.map((x): MenuAction => [x.label, null, x.href])}
      trigger={{
        "aria-label": "Other tabs",
        className: cn(
          "inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/45 max-sm:size-11 [&_svg]:size-4",
          className,
        ),
        children: <MoreHorizontalIcon />,
      }}
    />
  )
}

/** The page's own menu, beside its one main button: everything that is needed now and then. */
export function MoreActions({ actions }: { actions: MenuAction[] }) {
  if (!actions.length) return null
  return (
    <Actions
      actions={actions}
      trigger={{
        className: cn(buttonVariants({ variant: "outline", size: "lg" }), "max-sm:size-11 max-sm:px-0"),
        children: (
          <>
            <span className="max-sm:sr-only">More actions</span>
            <ChevronDownIcon className="max-sm:hidden" />
            <MoreHorizontalIcon className="sm:hidden" />
          </>
        ),
      }}
    />
  )
}

/** The "⋯" at the end of a row or card: everything that is not the next step. */
export function ActionMenu({
  label,
  actions,
  disabled,
  className,
}: {
  label: string
  actions: MenuAction[]
  disabled?: boolean
  className?: string
}) {
  if (!actions.length) return null
  return (
    <Actions
      actions={actions}
      trigger={{
        "aria-label": label,
        disabled,
        className: cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "text-muted-foreground max-sm:size-11", className),
        children: <MoreHorizontalIcon />,
      }}
    />
  )
}
