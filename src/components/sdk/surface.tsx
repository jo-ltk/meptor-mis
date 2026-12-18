import { InfoIcon, TriangleAlertIcon, OctagonAlertIcon, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Meptor surfaces on plain HTML + design tokens (ui-sdk ships behaviours, not static layout parts).
 * Server-safe: no client state.
 */

/** Small tag that keeps the client's Weekly Update Sheet code visible without making it the title. */
export function SheetCode({ code }: { code?: string }) {
  if (!code) return null
  return (
    <span
      className="inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 text-[11px] font-medium tracking-wide text-muted-foreground tabular-nums"
      title={`Weekly Update Sheet section ${code}`}
    >
      {code}
    </span>
  )
}

/** A titled card. `code` shows the sheet section code as a secondary tag next to the plain-language title. */
export function Panel({
  title,
  description,
  code,
  action,
  children,
  className,
  bodyClassName,
  muted = false,
  ...props
}: Omit<React.ComponentProps<"section">, "title"> & {
  title?: React.ReactNode
  description?: React.ReactNode
  code?: string
  action?: React.ReactNode
  bodyClassName?: string
  /** Quieter surface for secondary content. */
  muted?: boolean
}) {
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col gap-4 rounded-xl border py-5 text-sm text-card-foreground",
        muted ? "bg-muted/40" : "bg-card shadow-card",
        className,
      )}
      {...props}
    >
      {(title || action) && (
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 sm:px-5">
          <div className="grid min-w-0 gap-1">
            {title && (
              <h3 className="flex flex-wrap items-center gap-2 font-heading text-card-title text-card-foreground">
                {title}
                <SheetCode code={code} />
              </h3>
            )}
            {description && <p className="text-body-sm text-muted-foreground">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={cn("min-w-0 px-4 sm:px-5", bodyClassName)}>{children}</div>
    </section>
  )
}

/** Page-level section heading (h2) with an optional description and right-aligned slot. */
export function SectionHeading({
  id,
  title,
  description,
  children,
}: {
  id?: string
  title: React.ReactNode
  description?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 id={id} className="text-section-title text-foreground">
          {title}
        </h2>
        {description && <p className="text-body-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </div>
  )
}

const NOTICE: Record<"info" | "warning" | "destructive", { cls: string; icon: LucideIcon }> = {
  info: { cls: "bg-secondary text-secondary-foreground", icon: InfoIcon },
  warning: { cls: "bg-warning-soft text-warning", icon: TriangleAlertIcon },
  destructive: { cls: "bg-destructive-soft text-destructive", icon: OctagonAlertIcon },
}

/** Inline message. Warnings and errors are announced; info is not. */
export function Notice({
  tone = "info",
  icon,
  children,
  className,
}: {
  tone?: keyof typeof NOTICE
  icon?: LucideIcon
  children: React.ReactNode
  className?: string
}) {
  const { cls, icon: DefaultIcon } = NOTICE[tone]
  const Icon = icon ?? DefaultIcon
  return (
    <div
      role={tone === "info" ? undefined : "status"}
      className={cn("flex items-start gap-3 rounded-lg px-4 py-3 text-sm", cls, className)}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
