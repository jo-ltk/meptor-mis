"use client"

import { useFormStatus } from "react-dom"
import { Spinner } from "@/components/ui/spinner"

/**
 * Submit button that disables itself while its form's server action is running, so a double click cannot submit
 * twice. Optional confirmation prompt. (Server-side protections - idempotency keys, row locks and unique keys - still
 * apply; this only stops accidental duplicate clicks.)
 */
export function SubmitButton({ children, className, confirm, pendingText = "Saving…", name, value }: { children: React.ReactNode; className: string; confirm?: string; pendingText?: string; name?: string; value?: string }) {
  const { pending } = useFormStatus()
  return (
    <button
      type="submit"
      name={name}
      value={value}
      className={className}
      disabled={pending}
      aria-busy={pending}
      onClick={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault()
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
