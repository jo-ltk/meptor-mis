"use client"

import { ChartColumnIcon, DownloadIcon, UploadIcon } from "lucide-react"
import { MoreActions, type MenuAction } from "@/components/records/action-menu"

/** What is needed now and then, out of the way. `null` = not allowed, so not offered. */
export function LeadsMenu({ links }: { links: { statistics: string; import: string | null; export: string | null } }) {
  const actions: MenuAction[] = [["Statistics", ChartColumnIcon, links.statistics]]
  if (links.import) actions.unshift(["Import", UploadIcon, links.import])
  if (links.export) actions.push(["Export to Excel", DownloadIcon, links.export, "file"])
  return <MoreActions actions={actions} />
}
