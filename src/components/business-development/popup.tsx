"use client"

import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { FormHostContext, confirmDiscard, type FormHost } from "@/components/form/form-kit"
import { RecordDialog } from "@/components/records/record-dialog"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { showTip, tipAfterSave } from "@/lib/next-step-tip"
import { pageDrawn, usePageDrawn } from "@/lib/page-drawn"
import { SAVED } from "@/lib/saved-message"
import { answerOf } from "@/lib/use-action"
import { useRedraw } from "./use-redraw"
import { cheer } from "@/components/fun/cheer"

/** The longest a saved popup stays open for the figures behind it. */
const SHOWN_MS = 3000

/** A form in the app's centred popup. It asks before unsaved typing is lost and closes itself once the form has saved. */
export function Popup({
  title,
  description,
  size = "md",
  onClose,
  stay = false,
  onSaved,
  children,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  size?: "sm" | "md" | "lg"
  onClose: () => void
  /** Keep the page that is open after saving. Otherwise a saved record that has its own page is opened. */
  stay?: boolean | string
  /** Instead of closing with a message, for example to go on to the next popup. */
  onSaved?: () => void
  children: React.ReactNode
}) {
  const redraw = useRedraw()
  const dirty = useRef(false)
  const asking = useRef(false)
  const opening = useRef(false)
  const latest = useRef({ onClose, onSaved, stay })
  useEffect(() => {
    latest.current = { onClose, onSaved, stay }
  })
  // The saved record's page opens over this one, which Next only hides: it must not still show the popup when it comes back.
  useLayoutEffect(() => () => void (opening.current && latest.current.onClose()), [])
  const host = useMemo<FormHost>(
    () => ({
      onDirty: (d) => void (dirty.current = d),
      onSaved: async (to) => {
        const { onClose, onSaved, stay } = latest.current
        const url = to ? new URL(to, window.location.href) : null
        if (url && !stay && url.pathname !== window.location.pathname) {
          opening.current = true
          return false
        }
        // Every save redraws the page behind, also when another popup follows: its header must not keep the old status.
        redraw()
        if (onSaved) {
          onSaved()
          return true
        }
        // Closed at once, the page still showed the old balance next to "Payment recorded" until its new figures arrived.
        dirty.current = false
        await pageDrawn(SHOWN_MS)
        onClose()
        const saved = url?.searchParams.get("saved") ?? ""
        if (SAVED[saved] === SAVED.recorded) cheer()
        const tip = url && tipAfterSave(url.pathname, saved)
        if (!tip || !showTip(tip)) toast.success(typeof stay === "string" ? stay : (SAVED[saved] ?? "Saved."), tip ? { duration: 4000 } : undefined)
        return true
      },
    }),
    [redraw],
  )
  async function leave() {
    if (asking.current || opening.current) return
    asking.current = true
    const ok = !dirty.current || (await confirmDiscard())
    asking.current = false
    if (ok) onClose()
  }
  return (
    <RecordDialog open size={size} title={title} description={description} onRequestClose={leave}>
      <FormHostContext.Provider value={host}>{children}</FormHostContext.Provider>
    </RecordDialog>
  )
}

const FormWait = () => (
  <div role="status" aria-label="Getting everything ready" className="wait-in grid gap-4">
    <Skeleton className="h-11 rounded-xl" />
    <Skeleton className="h-24 rounded-xl" />
    <Skeleton className="h-11 rounded-xl" />
  </div>
)

/** A form filled in by the page behind it. Opened right after a save, it waits until that page shows what was saved. */
function FromPage({ children }: { children: React.ReactNode }) {
  return usePageDrawn() ? children : <FormWait />
}

/** A button that opens a form in a popup. */
export function PopupButton({
  label,
  icon,
  variant = "outline",
  buttonSize,
  className,
  children,
  ...popup
}: Omit<React.ComponentProps<typeof Popup>, "onClose"> & {
  label: React.ReactNode
  icon?: React.ReactNode
  variant?: React.ComponentProps<typeof Button>["variant"]
  buttonSize?: React.ComponentProps<typeof Button>["size"]
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant={variant} size={buttonSize} className={className} onClick={() => setOpen(true)}>
        {icon}
        {label}
      </Button>
      {open && (
        <Popup {...popup} onClose={() => setOpen(false)}>
          <FromPage>{children}</FromPage>
        </Popup>
      )}
    </>
  )
}

type Answer<T> = { ok: true; data: T } | { ok: false; error: string }

/** Loads what a popup's form opens with, then shows the form. */
export function Loaded<T>({ load, children }: { load: () => Promise<Answer<T | null>>; children: (data: T) => React.ReactNode }) {
  const [loaded, setAnswer] = useState<Answer<T | null> | null>(null)
  // The form is drawn in small pieces, so the popup keeps moving. Not startTransition: that would wait for a save still running.
  const answer = useDeferredValue(loaded)
  const [attempt, setAttempt] = useState(0)
  const [first] = useState(() => load)
  useEffect(() => {
    let current = true
    void answerOf(first).then((a) => current && setAnswer(a))
    return () => void (current = false)
  }, [first, attempt])
  if (!answer) return <FormWait />
  if (answer.ok && answer.data) return <>{children(answer.data)}</>
  return (
    <div role="alert" className="grid justify-items-start gap-3">
      <p>{answer.ok ? "This record is no longer available. Close this and reload the page." : answer.error}</p>
      <Button
        variant="outline"
        onClick={() => {
          setAnswer(null)
          setAttempt((n) => n + 1)
        }}
      >
        Try again
      </Button>
    </div>
  )
}
