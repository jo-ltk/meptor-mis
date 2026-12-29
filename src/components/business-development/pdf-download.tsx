"use client"

import { useState } from "react"
import { DownloadIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { loadOnOpen } from "@/components/ui/on-reach"

const load = () => import("./pdf-preview")
const PdfPreview = loadOnOpen(load, (m) => m.PdfPreview)

/** "Download PDF" on a quotation or an invoice: the file is shown first, and saved from there. */
export function PdfDownload({ href, title, testId }: { href: string; title: string; testId: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" data-testid={testId} onPointerEnter={() => void load()} onClick={() => setOpen(true)}>
        <DownloadIcon />
        Download PDF
      </Button>
      {open && <PdfPreview href={href} title={title} onClose={() => setOpen(false)} />}
    </>
  )
}
