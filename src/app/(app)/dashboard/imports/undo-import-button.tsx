"use client"

import { useState } from "react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { answerOf } from "@/lib/use-action"
import { previewUndoImport, undoImport } from "./actions"
import { useRedrawAfterSave } from "@/lib/page-drawn"

type Preview = { filename: string; archived: number; kept: number }

/** Admin-only undo for a saved import. Shows exact archive/keep counts before confirming. */
export function UndoImportButton({
  batchId,
  variant = "outline",
  onUndone,
}: {
  batchId: string
  variant?: "outline" | "ghost"
  onUndone?: () => void
}) {
  const redraw = useRedrawAfterSave()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)

  async function open() {
    if (busy) return
    setBusy(true)
    const res = await answerOf(() => previewUndoImport(batchId))
    setBusy(false)
    if (!res.ok) return toast.error(res.error)
    setPreview(res.data)
  }

  async function confirm() {
    if (busy) return
    setBusy(true)
    const res = await answerOf(() => undoImport(batchId), 120_000)
    setBusy(false)
    setPreview(null)
    if (!res.ok) return toast.error(res.error)
    toast.success("Import undone.", {
      description:
        res.data.kept > 0
          ? `${res.data.archived} archived. ${res.data.kept} already worked on, so kept.`
          : `${res.data.archived} archived.`,
    })
    onUndone?.()
    redraw()
  }

  return (
    <>
      <Button variant={variant} size="sm" className="min-h-11" disabled={busy} onClick={() => void open()}>
        {busy && <Spinner />}
        Undo this import
      </Button>
      <AlertDialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Undo this import?</AlertDialogTitle>
            <AlertDialogDescription>
              {preview &&
                `This will archive ${preview.archived} record${preview.archived === 1 ? "" : "s"} added by ${preview.filename}.` +
                  (preview.kept > 0
                    ? ` ${preview.kept} record${preview.kept === 1 ? " was" : "s were"} touched since and will be kept.`
                    : "") +
                  " Records this import only updated are not changed."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={busy} onClick={() => void confirm()}>
              {busy && <Spinner />}
              Undo import
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
