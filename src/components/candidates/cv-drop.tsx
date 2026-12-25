"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { FileUserIcon } from "lucide-react"
import { handOver } from "@/lib/drop-to-fill/handoff"

/** A CV dropped anywhere on the Candidates page opens "Add candidate" with that CV already being read. */
export function CvDrop({ href }: { href: string }) {
  const router = useRouter()
  const [over, setOver] = useState(false)
  useEffect(() => {
    // An open record has its own place for a CV. (ui-sdk dialogs are popovers; the chat panel is not one.)
    const ours = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files") && !document.querySelector('[role="dialog"]:popover-open')
    const drag = (e: DragEvent) => {
      if (!ours(e)) return
      e.preventDefault()
      setOver(true)
    }
    const leave = (e: DragEvent) => !e.relatedTarget && setOver(false)
    const drop = (e: DragEvent) => {
      if (!ours(e)) return
      e.preventDefault()
      setOver(false)
      const file = e.dataTransfer?.files[0]
      if (!file) return
      handOver("candidate", file)
      router.push(href)
    }
    window.addEventListener("dragover", drag)
    window.addEventListener("dragleave", leave)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragover", drag)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("drop", drop)
    }
  }, [router, href])
  if (!over) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-background/80 p-6">
      <p className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-card px-8 py-10 text-section-title shadow-pop">
        <FileUserIcon aria-hidden className="size-6 text-primary" />
        Drop the CV to add the candidate
      </p>
    </div>
  )
}
