"use client"

import { useTransition } from "react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { eraseAllData } from "./erase-actions"

export function DangerZone() {
  const [busy, start] = useTransition()
  const erase = () =>
    start(async () => {
      const sure = await confirmDialog({
        title: "Delete all data?",
        description: "Every record and every other staff login is deleted. Your login and the settings stay. This cannot be undone.",
        confirmLabel: "Delete all data",
        destructive: true,
      })
      if (!sure) return
      const result = await eraseAllData()
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      // A full load, so nothing already on screen or cached in the browser survives.
      window.location.assign("/dashboard")
    })
  return (
    <section className="rounded-xl border border-destructive/40 p-4 sm:p-5">
      <h2 className="text-section-title">Delete all data</h2>
      <p className="mt-1 text-body-sm text-muted-foreground">
        Start again from an empty dashboard. Candidates, business records, money records and other staff logins are removed.
      </p>
      <Button variant="destructive" className="mt-3" disabled={busy} onClick={erase}>
        {busy ? "Deleting…" : "Delete all data"}
      </Button>
    </section>
  )
}
