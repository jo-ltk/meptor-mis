"use client"

import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { HoverLink as Link } from "@/components/hover-link"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import type { Reached } from "@/components/ui/on-reach"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"
import type { MenuAction } from "./action-menu"

/** The open side of ActionMenu, loaded when its button is reached. */
export default function OpenedMenu({ actions, trigger, startOpen }: Reached & { actions: MenuAction[] }) {
  return (
    <Menu {...useOpen(undefined, startOpen)}>
      <MenuTrigger {...trigger} />
      <MenuContent align="end" sideOffset={6} className={cn(POPUP, "min-w-52 [&_[role=menuitem]]:min-h-10 sm:[&_[role=menuitem]]:min-h-8")}>
        {actions.map(([text, Icon, run, extra]) => (
          <MenuItem
            key={typeof run === "string" ? run : String(text)}
            className={cn(MENU_ITEM, extra === "danger" && "text-destructive [&_svg]:text-destructive")}
            // A file download is a plain link and not a page navigation.
            {...(typeof run !== "string" ? { onClick: run } : { render: extra === "file" ? <a href={run} /> : <Link href={run} /> })}
          >
            {Icon && <Icon />}
            {text}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  )
}
