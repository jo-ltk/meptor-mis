import Link from "next/link"
import { DownloadIcon, FileSpreadsheetIcon, UploadIcon, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { cn } from "@/lib/utils"

/**
 * What to show when a table, chart or page has no data: icon in a 44px aqua circle, a title that
 * says what is missing, a sentence that says how to get it, and ONE action that fixes it.
 * `bordered` (default) draws the dashed card; set false when it already sits inside a Card.
 */
export function EmptyState({
  icon: Icon = FileSpreadsheetIcon,
  title,
  description,
  action,
  bordered = true,
  className,
}: {
  icon?: LucideIcon
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  bordered?: boolean
  className?: string
}) {
  return (
    <Empty className={cn("gap-5 py-12", bordered && "border border-dashed border-input bg-card", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {action && (
        <EmptyContent>
          <div className="flex flex-wrap justify-center gap-2">{action}</div>
        </EmptyContent>
      )}
    </Empty>
  )
}

/** Page-level empty state before the first import. */
export function NoDataEmpty({ canImport, what = "data" }: { canImport: boolean; what?: string }) {
  return (
    <EmptyState
      title={`No ${what} yet`}
      description={
        canImport
          ? "Export your records from the CRM to Excel or CSV and upload them. We check every row before anything is saved."
          : "An MIS Manager needs to upload the first Excel file before reports can be shown."
      }
      action={
        canImport && (
          <>
            <Button nativeButton={false} render={<Link href="/imports" />}>
              <UploadIcon />
              Upload an Excel file
            </Button>
            <Button nativeButton={false} variant="ghost" render={<a href="/api/template" />}>
              <DownloadIcon />
              Download the template
            </Button>
          </>
        )
      }
    />
  )
}
