"use client"

/**
 * The app's one confirmation popup (ui-sdk alert dialog, Meptor tokens). Use it instead of `window.confirm` or a
 * per-page dialog:
 *
 *   if (!(await confirmDialog({ title: "Delete this row?", destructive: true }))) return
 *   const reason = await confirmWithReason({ title: "Archive Asha?", reason: { label: "Reason (required)" } })
 *
 * `<ConfirmDialogHost />` is rendered once in the root layout; both functions can be called from any client code.
 */
import * as React from "react"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createConfirm,
} from "@ui-sdk/react/alert-dialog"
import { cn } from "@/lib/utils"

export type ConfirmDialogOptions = {
  title: React.ReactNode
  description?: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** Red confirm button for irreversible actions (delete, disable, archive, cancel). */
  destructive?: boolean
}

type ReasonField = { label: string; minLength?: number; maxLength?: number }
/** `nonce` identifies one opening of the popup, so its body (reason text, scroll) always starts fresh. */
type Payload = ConfirmDialogOptions & { reason?: ReasonField; nonce: number }

const confirm = createConfirm<Payload>()
// The text typed into the optional reason box of the popup that is open now.
let reasonText = ""
let nonce = 0

/**
 * Lets the caller's own event (or React transition) end first. React holds back every update made inside a transition until that
 * transition is over: a popup opened there was never drawn while the transition waited for its answer, so the button said "Deleting…"
 * for good and nothing was deleted.
 */
const outsideTransition = () => new Promise<void>((resolve) => queueMicrotask(resolve))

/** Opens the shared popup and resolves `true` only when the user presses the confirm button. */
export async function confirmDialog(options: ConfirmDialogOptions | string): Promise<boolean> {
  await outsideTransition()
  return confirm({ ...(typeof options === "string" ? { title: options } : options), nonce: ++nonce })
}

/** Same popup with a required text box; resolves the trimmed text, or `null` when cancelled. */
export async function confirmWithReason(options: ConfirmDialogOptions & { reason: ReasonField }): Promise<string | null> {
  await outsideTransition()
  reasonText = ""
  const ok = await confirm({ ...options, nonce: ++nonce })
  return ok ? reasonText.trim() : null
}

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
const BUTTON =
  "inline-flex h-9 items-center rounded-full px-4 text-label transition-colors disabled:pointer-events-none disabled:opacity-50"

function ConfirmBody({ o }: { o: Payload }) {
  const [text, setText] = React.useState("")
  const min = o.reason?.minLength ?? 3
  const blocked = !!o.reason && text.trim().length < min
  return (
    <>
      <AlertDialogTitle className="text-section-title">{o.title}</AlertDialogTitle>
      {o.description && (
        <AlertDialogDescription render={<div />} className="mt-1.5 text-body-sm text-muted-foreground">
          {o.description}
        </AlertDialogDescription>
      )}
      {o.reason && (
        <label className="mt-4 grid gap-1 text-body-sm text-foreground">
          {o.reason.label}
          <textarea
            className={cn("min-h-16 rounded-md border border-border bg-background px-3 py-2", FOCUS)}
            maxLength={o.reason.maxLength ?? 500}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              reasonText = e.target.value
            }}
          />
        </label>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <AlertDialogClose className={cn(BUTTON, "border border-border bg-background text-foreground hover:bg-accent", FOCUS)}>
          {o.cancelLabel ?? "Cancel"}
        </AlertDialogClose>
        <AlertDialogClose
          value="confirm"
          disabled={blocked}
          className={cn(
            BUTTON,
            o.destructive
              ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
              : "bg-primary text-primary-foreground hover:bg-primary-strong",
            FOCUS,
          )}
        >
          {o.confirmLabel ?? "Confirm"}
        </AlertDialogClose>
      </div>
    </>
  )
}

export function ConfirmDialogHost() {
  return (
    <AlertDialog controller={confirm.controller}>
      <AlertDialogBackdrop className="fixed inset-0 z-[60] bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
      <AlertDialogContent<Payload>
        className={cn(
          "fixed top-1/2 left-1/2 z-[60] m-0 w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-pop",
          "transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none",
        )}
      >
        {(state) => (state.payload ? <ConfirmBody key={state.payload.nonce} o={state.payload} /> : null)}
      </AlertDialogContent>
    </AlertDialog>
  )
}
