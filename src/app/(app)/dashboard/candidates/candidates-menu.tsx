"use client"

import Link from "next/link"
import { ChartColumnIcon, ChevronDownIcon, DownloadIcon, UploadIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"

/** A file download, so a plain link and not a page navigation. */
const EXPORT_URL = "/api/exports/leads?type=candidate&format=xlsx"

export function CandidatesMenu({ canImport, canExport }: { canImport: boolean; canExport: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="lg" />}>
        More
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52 [&_[role=menuitem]]:min-h-10 sm:[&_[role=menuitem]]:min-h-8">
        <DropdownMenuItem render={<Link href="/dashboard/candidates/statistics" />}>
          <ChartColumnIcon />
          Statistics
        </DropdownMenuItem>
        {canImport && (
          <DropdownMenuItem render={<Link href="/dashboard/imports" />}>
            <UploadIcon />
            Import from Excel
          </DropdownMenuItem>
        )}
        {canExport && (
          <DropdownMenuItem render={<a href={EXPORT_URL} />}>
            <DownloadIcon />
            Export to Excel
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
