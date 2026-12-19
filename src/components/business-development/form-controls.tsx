"use client"

import { useFormStatus } from "react-dom"
import { confirmDialog } from "@/components/confirm-dialog"
import { usePendingStall } from "@/components/pending-submit"
import { Spinner } from "@/components/ui/spinner"

/**
 * Submit button that disables itself while its form's server action is running, so a double click cannot submit
 * twice. Optional confirmation through the app's shared popup (`confirmDialog`). (Server-side protections -
 * idempotency keys, row locks and unique keys - still apply; this only stops accidental duplicate clicks.)
 */
export function SubmitButton({
  children,
  className,
  confirm,
  confirmLabel,
  pendingText = "Saving…",
  name,
  value,
}: {
  children: React.ReactNode
  className: string
  confirm?: string
  confirmLabel?: string
  pendingText?: string
  name?: string
  value?: string
}) {
  const { pending: formPending } = useFormStatus()
  // Never stuck on "Saving...": after the save timeout the button is usable again (see usePendingStall).
  const stalled = usePendingStall(formPending)
  const pending = formPending && !stalled
  return (
    <button
      type="submit"
      name={name}
      value={value}
      className={className}
      disabled={pending}
      aria-busy={pending}
      onClick={async (event) => {
        if (!confirm) return
        event.preventDefault()
        const button = event.currentTarget
        if (await confirmDialog({ title: confirm, confirmLabel })) {
          // requestSubmit with the button as submitter keeps its name/value and does not fire this handler again.
          button.form?.requestSubmit(button)
        }
      }}
    >
      {pending ? (
        <span className="inline-flex items-center justify-center gap-2">
          <Spinner className="size-3.5" aria-hidden />
          {pendingText}
        </span>
      ) : (
        children
      )}
    </button>
  )
}
