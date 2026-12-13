import Link from "next/link"
import { DownloadIcon, FileSpreadsheetIcon, UploadIcon, type LucideIcon } from "lucide-react"
import { buttonClass } from "@/components/sdk/styles"
import { cn } from "@/lib/utils"

/**
 * What to show when a table, chart or page has no data: icon in a 44px aqua circle, a title that
 * says what is missing, a sentence that says how to get it, and ONE action that fixes it.
 * `bordered` (default) draws the dashed card; set false when it already sits inside a card.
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
    <div
      className={cn(
        "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-5 rounded-xl p-6 py-12 text-center text-balance",
        bordered && "border border-dashed border-input bg-card",
        className
      )}
    >
      <div className="flex max-w-sm flex-col items-center gap-2">
        <div className="mb-2 flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
          <Icon aria-hidden className="size-[18px]" />
        </div>
        <p className="font-heading text-card-title text-foreground">{title}</p>
        {description && <p className="text-body-sm text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary">{description}</p>}
      </div>
      {action && <div className="flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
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
            <Link href="/dashboard/imports" className={buttonClass()}>
              <UploadIcon aria-hidden />
              Upload an Excel file
            </Link>
            <a href="/api/template" className={buttonClass({ variant: "ghost" })}>
              <DownloadIcon aria-hidden />
              Download the template
            </a>
          </>
        )
      }
    />
  )
}
