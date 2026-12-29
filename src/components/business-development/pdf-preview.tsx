"use client"

import { useEffect, useRef, useState } from "react"
import { RecordDialog } from "@/components/records/record-dialog"
import { Button } from "@/components/ui/button"
import { fileNameOf } from "@/lib/download"

type File = { bytes: ArrayBuffer; name: string }

/** Draws the file's own pages. A frame could not show it: the app forbids framing, and phones have no PDF viewer for one. */
async function draw(bytes: ArrayBuffer, into: HTMLElement) {
  const { getDocumentProxy } = await import("unpdf")
  // A copy: the reader takes over the bytes it is given, and these are still to be saved.
  const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)))
  const pages: HTMLCanvasElement[] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    const viewport = page.getViewport({ scale: 2 })
    const canvas = document.createElement("canvas")
    canvas.width = viewport.width
    canvas.height = viewport.height
    canvas.className = "h-auto w-full rounded-md border border-border bg-white shadow-card"
    canvas.setAttribute("role", "img")
    canvas.setAttribute("aria-label", `Page ${n} of ${pdf.numPages}`)
    await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise
    pages.push(canvas)
  }
  into.replaceChildren(...pages)
}

function save({ bytes, name }: File) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }))
  Object.assign(document.createElement("a"), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** The PDF is made once: what is shown here is what "Download PDF" saves. */
export function PdfPreview({ href, title, onClose }: { href: string; title: string; onClose: () => void }) {
  const pages = useRef<HTMLDivElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [state, setState] = useState<"loading" | "shown" | "failed" | "undrawn">("loading")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      let got: File
      try {
        const res = await fetch(`${href}?inline=1`, { signal: controller.signal, credentials: "same-origin" })
        if (!res.ok) throw new Error(String(res.status))
        got = { bytes: await res.arrayBuffer(), name: fileNameOf(res.headers.get("content-disposition")) }
      } catch {
        if (!controller.signal.aborted) setState("failed")
        return
      }
      if (controller.signal.aborted) return
      setFile(got)
      try {
        await draw(got.bytes, pages.current!)
        if (!controller.signal.aborted) setState("shown")
      } catch {
        if (!controller.signal.aborted) setState("undrawn")
      }
    })()
    return () => controller.abort()
  }, [href, attempt])

  return (
    <RecordDialog
      open
      size="lg"
      title={title}
      onRequestClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button disabled={!file} onClick={() => file && save(file)}>
            Download PDF
          </Button>
        </div>
      }
    >
      {state === "loading" && (
        <p role="status" className="py-10 text-center text-muted-foreground">
          Making the preview…
        </p>
      )}
      {state === "failed" && (
        <div className="grid justify-items-start gap-3">
          <p>The file could not be made. Check that you are signed in, then try again.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setState("loading")
              setAttempt((n) => n + 1)
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {state === "undrawn" && <p>The preview cannot be shown in this browser. You can still download the file.</p>}
      <div ref={pages} className="grid gap-4" />
    </RecordDialog>
  )
}
