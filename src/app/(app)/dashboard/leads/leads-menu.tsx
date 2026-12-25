"use client"

import Link from "next/link"
import { ChartColumnIcon, ChevronDownIcon, DownloadIcon, UploadIcon } from "lucide-react"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** What is needed now and then, out of the way. `null` = not allowed, so not offered. */
export function LeadsMenu({ links }: { links: { statistics: string; import: string | null; export: string | null } }) {
  return (
    <Menu>
      <MenuTrigger className={buttonVariants({ variant: "outline", size: "lg" })}>
        More
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={6} className={cn(POPUP, "min-w-52 [&_[role=menuitem]]:min-h-10 sm:[&_[role=menuitem]]:min-h-8")}>
        <MenuItem className={MENU_ITEM} render={<Link href={links.statistics} />}>
          <ChartColumnIcon />
          Statistics
        </MenuItem>
        {links.import && (
          <MenuItem className={MENU_ITEM} render={<Link href={links.import} />}>
            <UploadIcon />
            Import from Excel
          </MenuItem>
        )}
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
