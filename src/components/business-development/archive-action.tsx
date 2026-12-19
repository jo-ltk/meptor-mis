"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { confirmWithReason } from "@/components/confirm-dialog"
import { archiveBdAction, archiveStatusAction } from "@/app/(app)/dashboard/business-development/actions"
import type { BdArchiveKind } from "@/lib/business-development/archive"
import { formatDate } from "@/lib/dates"

/**
 * Admin-only archive (soft delete) for a Business Development record, with the shared confirmation
 * popup and a required reason. `description` must say exactly what else is cascade-archived.
 * Render only when the user holds records:archive; the server action and service check again.
 */
/**
 * TEST12: archiving an enquiry hung 60-90 s with no client timeout at all, then showed a generic
 * failure. Now the button stops waiting after 15 s and VERIFIES the archive state with a lightweight
 * read (polling a few times) before showing any error — a late-committing archive is success, and a
 * real failure is reported in ~30 s worst case instead of 90. Same pattern as mark-sent.
 */
const ARCHIVE_TIMEOUT_MS = 15_000
const VERIFY_POLLS = 4
const VERIFY_DELAY_MS = 3_000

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
  const [phase, setPhase] = useState<"idle" | "archiving" | "checking">("idle")
  const settled = useRef(false)
  const checking = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const pending = phase !== "idle"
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
          className="inline-flex min-h-10 items-center justify-center rounded-md border border-destructive/50 px-4 py-2 text-sm font-medium text-destructive hover:bg-destructive/5 disabled:opacity-50"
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
            settled.current = false
            checking.current = false
            setPhase("archiving")
            const succeed = (redirectTo?: string) => {
              if (settled.current) return
              settled.current = true
              setPhase("idle")
              router.push(redirectTo ?? "/dashboard/business-development?saved=archived")
            }
            const fail = (message: string) => {
              if (settled.current) return
              settled.current = true
              setPhase("idle")
              setError(message)
            }
            // Verify before error: poll the archive state; only a record that is still active after
            // polling (or a definite server refusal with the record still active) is a failure.
            const verifyThen = async (failureMessage: string) => {
              if (checking.current || settled.current) return
              checking.current = true
              setPhase("checking")
              for (let i = 0; i < VERIFY_POLLS; i++) {
                await new Promise((r) => setTimeout(r, VERIFY_DELAY_MS))
                if (settled.current) return
                const status = await archiveStatusAction({ kind, id }).catch(() => null)
                if (status?.ok && status.archived) return succeed()
                if (status?.ok && !status.archived && i === VERIFY_POLLS - 1) return fail(failureMessage)
              }
              if (!settled.current)
                fail(
                  "Archiving could not be confirmed. Reload the page to see whether it was archived before trying again — archiving again is safe.",
                )
            }
            // The action returns where to go (it never redirects). If it lands after the timeout, its
            // result still wins over the verification polling.
            const work = archiveBdAction(form)
            void work.then(
              (result) => {
                if (settled.current) return
                if (!result.error) succeed(result.redirectTo)
                else void verifyThen(result.error)
              },
              () => {
                if (!settled.current)
                  void verifyThen(
                    "Archiving could not be confirmed. Check your connection, then reload the page to see whether it was archived.",
                  )
              },
            )
            const timedOut = await Promise.race([
              work.then(
                () => false,
                () => false,
              ),
              new Promise<true>((r) => setTimeout(() => r(true), ARCHIVE_TIMEOUT_MS)),
            ])
            if (timedOut && !settled.current)
              void verifyThen(
                "Archiving is taking much longer than usual and the record is still active, so it did not go through. Try again.",
              )
          }}
        >
          {phase === "checking" ? "Checking…" : pending ? "Archiving…" : "Archive this record"}
        </button>
      </div>
    </div>
  )
}
