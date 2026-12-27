"use client"

/** Create/edit one vacancy. Plain fields staff already know from the employer record. */
import { toast } from "sonner"
import { BusyLabel } from "@/components/ui/busy-label"
import { Button } from "@/components/ui/button"
import { confirmDialog } from "@/components/confirm-dialog"
import { today } from "@/lib/dates"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { useAction } from "@/lib/use-action"
import { deleteVacancyAction, findEmployersAction, setVacancyStatusAction } from "../recruitment-actions"

import { useVacancyLive } from "./vacancy-live"

export type EmployerChoice = { id: string; name: string; contactPerson?: string | null; location?: string | null }

/** Looks employers up on the server: by a search, or by the names in a pasted message. */
export async function findEmployers(by: { search: string } | { text: string }): Promise<EmployerChoice[]> {
  const r = await findEmployersAction(by)
  if (!r.ok) throw new Error(r.error)
  return r.data
}
export const employerOption = (x: EmployerChoice) => {
  const more = [x.contactPerson, x.location].filter(Boolean).join(" · ")
  return { value: x.id, label: more ? `${x.name} (${more})` : x.name }
}

export const saveAnyway = (description: string, confirmLabel: string) =>
  confirmDialog({ title: "This job is already open", description, confirmLabel })

type StatusProps = { id: string; status: string; title: string; onDone?: (status: "open" | "closed") => void }

/**
 * Quick close / reopen for one vacancy (no editor needed). The list and the open count change at once
 * (vacancy-live.tsx) and the refreshed page confirms them; the employer's record updates its own copy (`onDone`).
 */
export function useVacancyStatus({ id, status, onDone }: Omit<StatusProps, "title">) {
  const [pending, run] = useAction()
  const live = useVacancyLive()
  const recordsChanged = useRecordsChanged()
  // The status saved on this screen, so the button changes with the badge and cannot send the same change twice.
  const next = (live?.list.find((v) => v.id === id)?.status ?? status) === "open" ? "closed" : "open"
  const change = async (confirmDuplicate = false): Promise<void> => {
    // Asked after `run`: the time spent reading the question does not count as waiting for the server.
    const second: { text?: string } = {}
    await run(async () => {
      const r = await setVacancyStatusAction({ id, status: next, confirmDuplicate })
      if (!r.ok && r.fields?.confirmDuplicate) return void (second.text = r.fields.confirmDuplicate)
      if (!r.ok) return void toast.error(r.error, { id: `vacancy-status-${id}` })
      toast.success(next === "closed" ? "Vacancy closed." : "Vacancy reopened.", { id: `vacancy-status-${id}` })
      live?.statusChanged(id, next, today(), r.data.updatedAt)
      onDone?.(next)
      recordsChanged()
    })
    if (second.text && (await saveAnyway(second.text, "Reopen anyway"))) await change(true)
  }
  return { pending, next, change }
}

export function VacancyStatusButton({ title, ...props }: StatusProps) {
  const { pending, next, change } = useVacancyStatus(props)
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending}
      aria-label={`${next === "closed" ? "Close" : "Reopen"} vacancy ${title}`}
      onClick={() => void change()}
    >
      <BusyLabel busy={pending ? "Saving…" : undefined}>{next === "closed" ? "Close vacancy" : "Reopen vacancy"}</BusyLabel>
    </Button>
  )
}

/**
 * Permanent delete for a closed vacancy (administrators). Nothing is offered while it is open; one that CVs were shared for says why it
 * stays. The server checks both again.
 */
export function VacancyDeleteButton({
  id,
  status,
  title,
  sharedCvs,
  onDone,
}: {
  id: string
  status: string
  title: string
  sharedCvs: number
  onDone?: () => void
}) {
  const [pending, run] = useAction()
  const live = useVacancyLive()
  const recordsChanged = useRecordsChanged()
  if ((live?.list.find((v) => v.id === id)?.status ?? status) !== "closed") return null
  if (sharedCvs) return <span className="text-xs text-muted-foreground">Cannot be deleted: it is kept with the CVs shared for it.</span>
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="text-destructive hover:bg-destructive/10"
      disabled={pending}
      aria-label={`Delete vacancy ${title}`}
      onClick={async () => {
        const ok = await confirmDialog({
          title: `Delete the vacancy ${title}?`,
          description: "This closed vacancy is deleted for good. This cannot be undone. The audit log keeps a record of this deletion.",
          confirmLabel: "Delete vacancy",
          destructive: true,
        })
        if (!ok) return
        await run(async () => {
          const r = await deleteVacancyAction({ id })
          if (!r.ok) {
            // Refused because the list is out of date (gone, reopened, or a CV was shared meanwhile): bring the list up to date too.
            recordsChanged()
            return void toast.error(r.error, { id: `vacancy-status-${id}` })
          }
          toast.success("Vacancy deleted.", { id: `vacancy-status-${id}` })
          live?.deleted(id)
          onDone?.()
          recordsChanged()
        })
      }}
    >
      {pending ? "Deleting…" : "Delete vacancy"}
    </Button>
  )
}
