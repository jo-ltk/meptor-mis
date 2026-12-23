import { Badge } from "@/components/ui/badge"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

export type StatusTone = "success" | "warning" | "destructive" | "neutral"

/** Status = soft fill + coloured text + 6px dot + a word. Never colour alone. */
export function StatusBadge({
  tone,
  children,
  busy,
  className,
}: {
  tone: StatusTone
  children: React.ReactNode
  busy?: boolean
  className?: string
}) {
  return (
    <Badge variant={tone} className={className}>
      {busy ? <Spinner className="size-3" aria-hidden /> : <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full bg-current")} />}
      {children}
    </Badge>
  )
}

const MAP: Record<string, { label: string; tone: StatusTone; busy?: boolean }> = {
  staged: { label: "Waiting for confirmation", tone: "warning" },
  committing: { label: "Saving", tone: "neutral", busy: true },
  committed: { label: "Saved", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  undone: { label: "Undone", tone: "neutral" },
  failed: { label: "Failed", tone: "destructive" },
}

export const BATCH_STATUS_LABEL: Record<string, string> = Object.fromEntries(Object.entries(MAP).map(([k, v]) => [k, v.label]))

export function BatchStatusBadge({ status }: { status: string }) {
  const m = MAP[status] ?? { label: status, tone: "neutral" as const }
  return (
    <StatusBadge tone={m.tone} busy={m.busy}>
      {m.label}
    </StatusBadge>
  )
}

/** Import preview row status → tone (labels stay with the caller). */
export const ROW_STATUS_TONE: Record<string, StatusTone> = {
  new: "success",
  update: "neutral",
  unchanged: "neutral",
  possible_duplicate: "warning",
  duplicate_in_file: "destructive",
  invalid: "destructive",
}

/** Result of a saved import row → tone. */
export const ROW_RESULT_TONE: Record<string, StatusTone> = {
  inserted: "success",
  updated: "neutral",
  unchanged: "neutral",
  skipped: "warning",
  rejected: "destructive",
}
