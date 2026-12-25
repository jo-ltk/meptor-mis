"use client"

import Link from "next/link"
import { ChartColumnIcon, ChevronDownIcon, DownloadIcon } from "lucide-react"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"

/** What is needed now and then, out of the way. `null` = not allowed, so not offered. */
export function LeadsMenu({ links }: { links: { statistics: string; export: string | null } }) {
  return (
    <Menu {...useOpen()}>
      <MenuTrigger className={buttonVariants({ variant: "outline", size: "lg" })}>
        More
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={6} className={cn(POPUP, "min-w-52 [&_[role=menuitem]]:min-h-10 sm:[&_[role=menuitem]]:min-h-8")}>
        <MenuItem className={MENU_ITEM} render={<Link href={links.statistics} />}>
          <ChartColumnIcon />
          Statistics
        </MenuItem>
        {links.export && (
          // A file download, so a plain link and not a page navigation.
          <MenuItem className={MENU_ITEM} render={<a href={links.export} />}>
            <DownloadIcon />
            Export to Excel
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  )
}
