"use client"

import { HoverLink as Link } from "@/components/hover-link"
import { MoreHorizontalIcon, type LucideIcon } from "lucide-react"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { useOpen } from "@/lib/use-open"
import { useReached } from "@/lib/use-reached"
import { cn } from "@/lib/utils"

/** What it says, its icon, and what it does or the page it opens. */
export type MenuAction = [label: string, icon: LucideIcon, run: string | (() => void)]

type Props = { label: string; actions: MenuAction[]; disabled?: boolean; className?: string }

/** The "⋯" at the end of a row or card: everything that is not the next step. */
export function ActionMenu(props: Props) {
  const { reached, button } = useReached()
  const { label, actions, disabled, className } = props
  if (!actions.length) return null
  const look = {
    "aria-label": label,
    disabled,
    className: cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "max-sm:size-11", className),
    children: <MoreHorizontalIcon />,
  }
  return reached ? (
    <OpenedMenu actions={actions} trigger={{ ...look, autoFocus: reached === "focus" }} startOpen={reached === "open"} />
  ) : (
    <button type="button" aria-haspopup="menu" aria-expanded={false} {...look} {...button} />
  )
}

function OpenedMenu({ actions, trigger, startOpen }: Pick<Props, "actions"> & { trigger: React.ComponentProps<typeof MenuTrigger>; startOpen: boolean }) {
  return (
    <Menu {...useOpen(undefined, startOpen)}>
      <MenuTrigger {...trigger} />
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
