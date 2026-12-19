"use client"

import { useEffect, useState, type ComponentProps } from "react"
import { useFormStatus } from "react-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { SAVE_TIMEOUT_MESSAGE, SAVE_TIMEOUT_MS } from "@/lib/save-timeout"

/**
 * True once a save has been pending for longer than `ms`. The form's own pending flag (useFormStatus) cannot be
 * cleared from outside, so a server action that never answers left the button on "Saving..." for good. After the
 * timeout the button says so (one toast) and becomes usable again; the server still refuses a duplicate save.
 */
export function usePendingStall(pending: boolean, ms: number = SAVE_TIMEOUT_MS) {
  const [stalled, setStalled] = useState(false)
  const [wasPending, setWasPending] = useState(pending)
  if (pending !== wasPending) {
    setWasPending(pending)
    if (!pending) {
      setStalled(false)
      // The save settled after all (often successfully): the "may still have been saved" toast is now
      // false, so take it down instead of leaving an error over a saved record.
      if (stalled) toast.dismiss("save-timeout")
    }
  }
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => {
      setStalled(true)
      toast.error(SAVE_TIMEOUT_MESSAGE, { id: "save-timeout" })
    }, ms)
    return () => clearTimeout(timer)
  }, [pending, ms])
  return pending && stalled
}

/**
 * Submit button for a server-action form that disables itself while the action runs, so a double click or tap
 * cannot send the form twice. The server still guards against duplicates on its own (contact lock + duplicate check).
 */
export function PendingSubmit({
  children,
  pendingText = "Saving…",
  ...props
}: Omit<ComponentProps<typeof Button>, "type"> & { pendingText?: string }) {
  const { pending } = useFormStatus()
  const stalled = usePendingStall(pending)
  const busy = pending && !stalled
  return (
    <Button {...props} type="submit" disabled={busy || props.disabled} aria-busy={busy}>
      {busy && <Spinner aria-hidden />}
      {busy ? pendingText : children}
    </Button>
  )
}
