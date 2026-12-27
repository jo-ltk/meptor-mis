import { HoverLink as Link } from "@/components/hover-link"
import { DownloadIcon, UploadIcon, type LucideIcon } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { Mascot, type MascotName } from "@/components/fun/mascot"
import { cn } from "@/lib/utils"

/**
 * What to show when a table, chart or page has no data: a little ghost looking around (no background), a title that
 * says what is missing, a sentence that says how to get it, and ONE action that fixes it.
 * `bordered` (default) draws the dashed card; set false when it already sits inside a card.
 */
export function EmptyState({
  title,
  description,
  action,
  bordered = true,
  mascot = "curious-ghost",
  className,
}: {
  /** Kept so existing callers still compile; the ghost replaces the icon. */
  icon?: LucideIcon
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  bordered?: boolean
  /** The animated character; defaults to the ghost ("nothing here"). Use loafing-cat for "all caught up". */
  mascot?: MascotName
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-5 rounded-xl p-6 py-12 text-center text-balance max-sm:gap-3 max-sm:py-6",
        bordered && "border border-dashed border-input bg-card shadow-card",
        className,
      )}
    >
      <div className="flex max-w-sm flex-col items-center gap-2">
        {/* "Nothing here": a little ghost looking around, on the page itself (no tile, no icon). */}
        <Mascot name={mascot} size={bordered ? 96 : 72} plain className="mb-1" />
        <p className="font-heading text-card-title text-foreground">{title}</p>
        {description && (
          <p className="text-body-sm text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary">
            {description}
          </p>
        )}
      </div>
      {action && <div className="flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}

/** Page-level empty state before the first import. */
export function NoDataEmpty({ canImport, what = "data" }: { canImport: boolean; what?: string }) {
  return (
    <EmptyState
      title={`No ${what} yet 👻`}
      description={
        canImport
          ? "Upload an Excel or CSV export from your CRM. We check every row first."
          : "An MIS Manager needs to upload the first Excel file before reports can be shown."
      }
      action={
        canImport && (
          <>
            <Link href="/dashboard/imports" className={buttonVariants()}>
              <UploadIcon aria-hidden />
              Upload an Excel file
            </Link>
            <a href="/api/template" className={buttonVariants({ variant: "ghost" })}>
              <DownloadIcon aria-hidden />
              Download the template
            </a>
          </>
        )
      }
    />
  )
}
