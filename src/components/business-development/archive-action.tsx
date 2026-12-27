"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { confirmWithReason } from "@/components/confirm-dialog"
import { archiveBdAction, archiveStatusAction } from "@/app/(app)/dashboard/business-development/actions"
import type { BdArchiveKind } from "@/lib/business-development/archive"
import { attemptArchive } from "@/lib/archive-attempt"
import { formatDate } from "@/lib/dates"

/**
 * Admin-only archive (soft delete) for a Business Development record, with the shared confirmation
 * popup and a required reason. `description` must say exactly what else is cascade-archived.
 * Render only when the user holds records:archive; the server action and service check again.
 */
export function BdArchiveAction({
  kind,
  id,
  title,
  description,
  schemaReady,
  archivedAt,
  archiveReason,
}: {
  kind: BdArchiveKind
  id: string
  /** e.g. `Archive Acme Ltd?` */
  title: string
  description: string
  schemaReady: boolean
  archivedAt: string | null
  archiveReason: string | null
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (archivedAt)
    return (
      <div role="status" className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
        {`Archived on ${formatDate(archivedAt)}`}
        {archiveReason ? ` — ${archiveReason}` : ""}. This record is hidden from lists, totals and reports; its history is kept and it
        cannot be changed.
      </div>
    )
  if (!schemaReady)
    return (
      <p className="text-sm text-muted-foreground">
        Archiving is not available yet: a database update (migration 0056) is still pending. Apply it, then this record can be archived.
      </p>
    )
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">{description}</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div>
        <button
          type="button"
          disabled={pending}
          aria-busy={pending}
          className="inline-flex min-h-10 items-center justify-center rounded-full border border-destructive/50 px-4 py-2 text-sm font-medium text-destructive hover:bg-destructive/5 disabled:opacity-50"
          onClick={async () => {
            const reason = await confirmWithReason({
              title,
              description,
              reason: { label: "Reason (required)", minLength: 3, maxLength: 500 },
              confirmLabel: "Archive",
              destructive: true,
            })
            if (!reason) return
            const form = new FormData()
            form.set("kind", kind)
            form.set("id", id)
            form.set("reason", reason)
            setError(null)
            setPending(true)
            const open = (to?: string) => {
              // An archived record must not linger in Recently viewed (app-navbar listens).
              window.dispatchEvent(new CustomEvent("meptor:record-archived", { detail: window.location.pathname }))
              router.push(to ?? "/dashboard/business-development?saved=archived")
            }
            // Always answers within 9 s, with an error staff can act on (archive-attempt.ts).
            const outcome = await attemptArchive(
              () => archiveBdAction(form),
              async () => {
                const status = await archiveStatusAction({ kind, id })
                return status.ok ? status.archived : null
              },
              (to) => {
                setError(null)
                open(to)
              },
            )
            setPending(false)
            if (outcome.ok) open(outcome.redirectTo)
            else setError(outcome.error)
          }}
        >
          {pending ? "Archiving…" : error ? "Try again" : "Archive this record"}
        </button>
      </div>
    </div>
  )
}
