"use client"

/** Create/edit one vacancy. Plain fields staff already know from the employer record. */
import { useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { confirmDialog } from "@/components/confirm-dialog"
import { DayInput } from "@/components/form/day-input"
import { controlClass } from "@/components/ui/control"
import { today } from "@/lib/dates"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { useAction } from "@/lib/use-action"
import { deleteVacancyAction, saveVacancyAction, setVacancyStatusAction } from "../recruitment-actions"

export type { VacancyFormValues } from "./vacancy-form-values"
import { useVacancyLive } from "./vacancy-live"
import { positionsWarning, type VacancyFormValues } from "./vacancy-form-values"

/**
 * Quick close / reopen for one vacancy (no editor needed). The card and the open count change at once
 * (vacancy-live.tsx) and the refreshed page confirms them; the employer's record updates its own copy (`onDone`).
 */
export function VacancyStatusButton({
  id,
  status,
  title,
  onDone,
}: {
  id: string
  status: string
  title: string
  onDone?: (status: "open" | "closed") => void
}) {
  const [pending, run] = useAction()
  const live = useVacancyLive()
  const recordsChanged = useRecordsChanged()
  // The status saved on this screen, so the button changes with the badge and cannot send the same change twice.
  const next = (live?.list.find((v) => v.id === id)?.status ?? status) === "open" ? "closed" : "open"
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={pending}
      aria-label={`${next === "closed" ? "Close" : "Reopen"} vacancy ${title}`}
      onClick={() =>
        run(async () => {
          const r = await setVacancyStatusAction({ id, status: next })
          if (!r.ok) return void toast.error(r.error, { id: `vacancy-status-${id}` })
          toast.success(next === "closed" ? "Vacancy closed." : "Vacancy reopened.", { id: `vacancy-status-${id}` })
          live?.statusChanged(id, next, today())
          onDone?.(next)
          recordsChanged()
        })
      }
    >
      {pending ? "Saving…" : next === "closed" ? "Close vacancy" : "Reopen vacancy"}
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
  if (sharedCvs)
    return <span className="text-xs text-muted-foreground">Cannot be deleted: it is kept with the CVs shared for it.</span>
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

export function VacancyForm({
  employers,
  initial,
  submitLabel,
  currentEmployerName,
  fixedEmployer = false,
  onSaved,
}: {
  employers: { id: string; name: string; contactPerson?: string | null; location?: string | null }[]
  initial: VacancyFormValues
  submitLabel: string
  /** Edit form: the vacancy's own employer name, shown even when that employer is no longer in the active list. */
  currentEmployerName?: string
  /** Opened inside one employer's record: that employer is not asked for again. */
  fixedEmployer?: boolean
  /** After a save, for a form that closes itself. */
  onSaved?: () => void
}) {
  const [v, setV] = useState(initial)
  const submissionKey = useRef<string>(undefined)
  const live = useVacancyLive()
  const recordsChanged = useRecordsChanged()
  // An edited vacancy whose employer is not among the active employers (e.g. archived) still shows its employer instead
  // of a blank "Choose employer".
  const missingEmployer = !!v.employerLeadId && !employers.some((x) => x.id === v.employerLeadId)
  const [pending, run] = useAction()
  const set = (patch: Partial<VacancyFormValues>) => {
    setV((x) => ({ ...x, ...patch }))
    // The refusal was about the values before this change.
    toast.dismiss("vacancy-validation")
  }
  const positionsNote = positionsWarning(v.positions)
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          const sent = v.status === "closed" && !v.closedDate ? { ...v, closedDate: today() } : v
          const r = await saveVacancyAction({ ...sent, submissionKey: (submissionKey.current ??= crypto.randomUUID()) })
          if (!r.ok) return void toast.error(r.error, { id: "vacancy-validation" })
          toast.dismiss("vacancy-validation")
          submissionKey.current = undefined // the next vacancy typed here is a new one
          toast.success(v.id ? "Vacancy updated." : "Vacancy created.")
          if (!v.id) setV({ ...initial, title: "", requirements: "", location: "" })
          // Listed and counted now; relying on the action's own response left the header at 0 and the list empty until a reload.
          live?.saved({ ...sent, id: r.data.id, employerName: employers.find((x) => x.id === v.employerLeadId)?.name ?? currentEmployerName ?? "" })
          recordsChanged()
          onSaved?.()
        })
      }}
    >
      <label hidden={fixedEmployer} className="grid gap-1 text-xs text-muted-foreground sm:col-span-2">
        Employer
        <select
          aria-label="Employer"
          className={controlClass}
          value={v.employerLeadId}
          onChange={(e) => set({ employerLeadId: e.target.value })}
          required
        >
          <option value="">Choose employer</option>
          {missingEmployer && <option value={v.employerLeadId}>{currentEmployerName ?? "Current employer"} (archived)</option>}
          {employers.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
              {[x.contactPerson, x.location].filter(Boolean).length
                ? ` (${[x.contactPerson, x.location].filter(Boolean).join(" · ")})`
                : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Vacancy title / role
        <input
          aria-label="Vacancy title"
          className={controlClass}
          value={v.title}
          autoCorrect="off"
          onChange={(e) => set({ title: e.target.value })}
          maxLength={180}
          placeholder="e.g. Staff Nurse"
          required
        />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Positions
        <input
          aria-label="Positions"
          type="number"
          min={1}
          max={10000}
          className={controlClass}
          value={v.positions}
          onChange={(e) => set({ positions: Number(e.target.value) })}
          required
        />
        {positionsNote && (
          <span role="status" className="text-destructive">
            {positionsNote}
          </span>
        )}
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Location
        <input
          aria-label="Location"
          className={controlClass}
          value={v.location}
          autoCorrect="off"
          onChange={(e) => set({ location: e.target.value })}
          maxLength={180}
          placeholder="e.g. Kochi"
        />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Status
        <select aria-label="Status" className={controlClass} value={v.status} onChange={(e) => set({ status: e.target.value })}>
          <option value="open">Open</option>
          <option value="closed">Closed</option>
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Opened date
        <DayInput aria-label="Opened date" value={v.openedDate} onChange={(openedDate) => set({ openedDate })} required />
      </label>
      {v.status === "closed" && (
        <label className="grid gap-1 text-xs text-muted-foreground">
          Closed date
          <DayInput aria-label="Closed date" value={v.closedDate} onChange={(closedDate) => set({ closedDate })} />
        </label>
      )}
      <label className="grid gap-1 text-xs text-muted-foreground sm:col-span-2">
        Requirement details (skills, experience, salary…)
        <textarea
          aria-label="Requirement details"
          className={controlClass}
          rows={3}
          value={v.requirements}
          onChange={(e) => set({ requirements: e.target.value })}
          maxLength={4000}
          placeholder="e.g. BSc Nursing, 2 years ICU experience, Malayalam speaking"
        />
      </label>
      <Button type="submit" size="sm" className="justify-self-start" disabled={pending}>
        {submitLabel}
      </Button>
    </form>
  )
}
