"use client"

import { useEffect, useEffectEvent, useState } from "react"
import { BanIcon, FileSpreadsheetIcon } from "lucide-react"
import { checkDrag, checkDrop, type DragVerdict } from "@/lib/imports/drop-file"
import { cn } from "@/lib/utils"

/**
 * Follows a file dragged over the window, so the drop box can light up before the pointer reaches it, and takes one Excel
 * or CSV file. A drop beside the box counts too: otherwise the browser would open the file and leave the page. While
 * `enabled` is false every file is refused, for the same reason.
 */
export function useFileDrop({
  enabled,
  onFile,
  onReject,
}: {
  enabled: boolean
  onFile: (file: File) => void
  onReject: (message: string) => void
}): DragVerdict | null {
  const [drag, setDrag] = useState<DragVerdict | null>(null)

  const over = useEffectEvent((e: DragEvent) => {
    const data = e.dataTransfer
    if (!data?.types.includes("Files")) return
    e.preventDefault()
    if (!enabled) {
      data.dropEffect = "none"
      return
    }
    const next = checkDrag([...data.items].filter((i) => i.kind === "file").map((i) => i.type))
    data.dropEffect = next.ok ? "copy" : "none"
    // dragover fires many times a second: only a changed answer renders again.
    setDrag((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
  })
  const drop = useEffectEvent((e: DragEvent) => {
    setDrag(null)
    if (!e.dataTransfer?.types.includes("Files")) return
    e.preventDefault()
    const files = [...e.dataTransfer.files]
    if (!enabled || !files.length) return
    const verdict = checkDrop(files.map((f) => f.name))
    if (verdict.ok) onFile(files[0])
    else onReject(`${verdict.title}. ${verdict.hint}`)
  })

  useEffect(() => {
    const onOver = (e: DragEvent) => over(e)
    const onDrop = (e: DragEvent) => drop(e)
    // No related element: the pointer left the window, or the drag was cancelled with Escape.
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrag(null)
    }
    window.addEventListener("dragenter", onOver)
    window.addEventListener("dragover", onOver)
    window.addEventListener("dragleave", onLeave)
    window.addEventListener("drop", onDrop)
    return () => {
      window.removeEventListener("dragenter", onOver)
      window.removeEventListener("dragover", onOver)
      window.removeEventListener("dragleave", onLeave)
      window.removeEventListener("drop", onDrop)
    }
  }, [])

  return drag
}

/** Blurs the drop box it sits in (a `relative` parent) and says whether the dragged file can be dropped. */
export function FileDropCover({ drag }: { drag: DragVerdict | null }) {
  if (!drag) return null
  const Icon = drag.ok ? FileSpreadsheetIcon : BanIcon
  return (
    <span
      role="status"
      data-slot="file-drop-cover"
      className={cn(
        "pointer-events-none absolute -inset-0.5 z-10 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 text-center backdrop-blur-md animate-in fade-in-0 zoom-in-95 duration-200 motion-reduce:animate-none",
        drag.ok ? "border-primary bg-primary/15" : "border-destructive bg-destructive/10",
      )}
    >
      <span
        className={cn(
          "grid size-16 place-items-center rounded-full shadow-lg",
          drag.ok ? "animate-bounce bg-primary text-primary-foreground motion-reduce:animate-none" : "bg-destructive text-white",
        )}
      >
        <Icon className="size-8" aria-hidden />
      </span>
      <span className="text-2xl font-semibold text-foreground">{drag.ok ? "Drop it here" : drag.title}</span>
      <span className="max-w-md text-sm text-foreground/80">{drag.ok ? "Let go to add this file." : drag.hint}</span>
    </span>
  )
}
