"use client"

import Link from "next/link"
import { ChartColumnIcon, ChevronDownIcon, DownloadIcon, UploadIcon } from "lucide-react"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** A file download, so a plain link and not a page navigation. */
const EXPORT_URL = "/api/exports/leads?type=candidate&format=xlsx"

export function CandidatesMenu({ canImport, canExport }: { canImport: boolean; canExport: boolean }) {
  return (
    <Menu>
      <MenuTrigger className={buttonVariants({ variant: "outline", size: "lg" })}>
        More
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuContent align="end" sideOffset={6} className={cn(POPUP, "min-w-52 [&_[role=menuitem]]:min-h-10 sm:[&_[role=menuitem]]:min-h-8")}>
        <MenuItem className={MENU_ITEM} render={<Link href="/dashboard/candidates/statistics" />}>
          <ChartColumnIcon />
          Statistics
        </MenuItem>
        {canImport && (
          <MenuItem className={MENU_ITEM} render={<Link href="/dashboard/imports" />}>
            <UploadIcon />
            Import from Excel
          </MenuItem>
        )}
        {canExport && (
          <MenuItem className={MENU_ITEM} render={<a href={EXPORT_URL} />}>
            <DownloadIcon />
            Export to Excel
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  )
}
