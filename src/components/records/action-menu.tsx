"use client"

import { MoreHorizontalIcon, type LucideIcon } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { onReach } from "@/components/ui/on-reach"
import { cn } from "@/lib/utils"

/** What it says, its icon, and what it does or the page it opens: a "file" to download, or an entry only a "phone" needs. */
export type MenuAction = [label: string, icon: LucideIcon, run: string | (() => void), extra?: "file" | "phone"]

export const Actions = onReach<{ actions: MenuAction[] }>(() => import("./opened-menu").then((m) => m.default))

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
        className: cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "max-sm:size-11", className),
        children: <MoreHorizontalIcon />,
      }}
    />
  )
}
