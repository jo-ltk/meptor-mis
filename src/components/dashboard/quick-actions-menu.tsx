"use client"

import Link from "next/link"
import {
  BriefcaseBusinessIcon,
  CalendarDaysIcon,
  ChartColumnIcon,
  FileDownIcon,
  FileSpreadsheetIcon,
  HandshakeIcon,
  HistoryIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react"
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu"
import { ICONS as NAV_ICONS } from "@/components/app-sidebar"
import { MENU_ITEM, MENU_LABEL, POPUP } from "@/components/sdk/styles"
import type { Reached } from "@/components/ui/on-reach"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"
import type { QuickActionGroup } from "./sdk"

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

/** The open side of QuickActionsMenu, loaded when its button is reached. */
export default function OpenedQuickActions({ groups, trigger, startOpen }: Reached & { groups: QuickActionGroup[] }) {
  const menu = useOpen(undefined, startOpen)
  return (
    // Non-modal: an outside press closes the menu AND reaches what it was aimed at (no swallowed first click).
    <Menu {...menu} modal={false}>
      <MenuTrigger {...trigger} />
      <MenuContent
        align="end"
        sideOffset={6}
        collisionPadding={12}
        className={cn(POPUP, "max-h-(--available-height) w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain")}
      >
        {groups.map((g, gi) => (
          <MenuGroup key={g.label}>
            {gi > 0 && <MenuSeparator className="mx-1 my-1.5 h-px bg-border" />}
            <MenuGroupLabel className={MENU_LABEL}>{g.label}</MenuGroupLabel>
            {g.items.map((item) => {
              const Icon = ICONS[item.icon] ?? NAV_ICONS[item.icon]
              return (
                <MenuItem key={item.href} render={<Link href={item.href} prefetch={false} />} className={MENU_ITEM}>
                  {Icon && (
                    <MenuItemIcon>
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
