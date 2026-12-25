"use client"

import { Spinner } from "@/components/ui/spinner"

/**
 * Full-screen "please wait" overlay for operations the user must not interrupt (import processing, saving an import).
 * Do NOT use for page navigation or ordinary loading: those use the top progress bar and page skeletons.
 */
export function BlockingOverlay({ open, title, description }: { open: boolean; title: string; description?: string }) {
  if (!open) return null
  return (
    <div
      data-slot="blocking-overlay"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-background/55 p-4 backdrop-blur-[3px] animate-in fade-in-0 duration-200 print:hidden"
    >
      <div
        role="status"
        aria-live="polite"
        className="flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border bg-popover px-6 py-7 text-center text-popover-foreground shadow-xl animate-in zoom-in-95 fade-in-0 duration-200"
      >
        <div className="grid size-12 place-items-center rounded-full bg-primary/10">
          <Spinner className="size-6 text-primary" aria-hidden />
        </div>
        <p className="text-sm font-semibold">{title}</p>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
    </div>
  )
}
