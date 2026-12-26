"use client"

import { ChartColumnIcon, ChevronDownIcon, DownloadIcon, MoreHorizontalIcon, UploadIcon } from "lucide-react"
import { Actions, type MenuAction } from "@/components/records/action-menu"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** What is needed now and then, out of the way. `null` = not allowed, so not offered. */
export function LeadsMenu({ links }: { links: { statistics: string; import: string | null; export: string | null } }) {
  const actions: MenuAction[] = [["Statistics", ChartColumnIcon, links.statistics]]
  // Wider screens have a button for it.
  if (links.import) actions.unshift(["Import", UploadIcon, links.import, "phone"])
  if (links.export) actions.push(["Export to Excel", DownloadIcon, links.export, "file"])
  return (
    <Actions
      actions={actions}
      trigger={{
        className: cn(buttonVariants({ variant: "outline", size: "lg" }), "max-sm:size-11 max-sm:px-0"),
        children: (
          <>
            <span className="max-sm:sr-only">More</span>
            <ChevronDownIcon className="max-sm:hidden" />
            <MoreHorizontalIcon className="sm:hidden" />
          </>
        ),
      }}
    />
  )
}
