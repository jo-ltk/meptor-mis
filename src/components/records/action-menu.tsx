"use client"

import { HoverLink as Link } from "@/components/hover-link"
import { MoreHorizontalIcon, type LucideIcon } from "lucide-react"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

/** What it says, its icon, and what it does or the page it opens. */
export type MenuAction = [label: string, icon: LucideIcon, run: string | (() => void)]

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
  const menu = useOpen()
  if (!actions.length) return null
  return (
    <Menu {...menu}>
      <MenuTrigger
        aria-label={label}
        disabled={disabled}
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "max-sm:size-11", className)}
      >
        <MoreHorizontalIcon />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={6} className={cn(POPUP, "min-w-52 [&_[role=menuitem]]:min-h-10 sm:[&_[role=menuitem]]:min-h-8")}>
        {actions.map(([text, Icon, run]) => (
          <MenuItem key={text} className={MENU_ITEM} {...(typeof run === "string" ? { render: <Link href={run} /> } : { onClick: run })}>
            <Icon />
            {text}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  )
}
