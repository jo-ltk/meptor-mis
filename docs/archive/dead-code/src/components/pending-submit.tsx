"use client"

import type { ComponentProps } from "react"
import { useFormStatus } from "react-dom"
import { Button } from "@/components/ui/button"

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
  return (
    <Button {...props} type="submit" disabled={pending || props.disabled} aria-busy={pending}>
      {pending ? pendingText : children}
    </Button>
  )
}
