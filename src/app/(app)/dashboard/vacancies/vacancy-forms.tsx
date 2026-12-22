"use client"

/** Create/edit one vacancy. Plain fields staff already know from the employer record. */
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { today } from "@/lib/dates"
import { saveVacancyAction, setVacancyStatusAction } from "../recruitment-actions"

export type { VacancyFormValues } from "./vacancy-form-values"
import type { VacancyFormValues } from "./vacancy-form-values"

/**
 * Quick close / reopen for one vacancy (no editor needed). The action revalidates the page, so the card, the open count and
 * the employer's record update with its response.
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
  onDone?: () => void
}) {
  const [pending, run] = useTransition()
  const next = status === "open" ? "closed" : "open"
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
          onDone?.()
        })
      }
    >
      {pending ? "Saving…" : next === "closed" ? "Close vacancy" : "Reopen vacancy"}
    </Button>
  )
}

export function VacancyForm({
  employers,
  initial,
  submitLabel,
  currentEmployerName,
}: {
  employers: { id: string; name: string; contactPerson?: string | null; location?: string | null }[]
  initial: VacancyFormValues
  submitLabel: string
  /** Edit form: the vacancy's own employer name, shown even when that employer is no longer in the active list. */
  currentEmployerName?: string
}) {
  const [v, setV] = useState(initial)
  // An edited vacancy whose employer is not among the active employers (e.g. archived) still shows its employer instead
  // of a blank "Choose employer".
  const missingEmployer = !!v.employerLeadId && !employers.some((x) => x.id === v.employerLeadId)
  const [pending, run] = useTransition()
  const set = (patch: Partial<VacancyFormValues>) => setV((x) => ({ ...x, ...patch }))
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          const r = await saveVacancyAction(v.status === "closed" && !v.closedDate ? { ...v, closedDate: today() } : v)
          if (!r.ok) return void toast.error(r.error, { id: "vacancy-validation" })
          toast.dismiss("vacancy-validation")
          toast.success(v.id ? "Vacancy updated." : "Vacancy added.")
          if (!v.id) setV({ ...initial, title: "", requirements: "", location: "" })
          // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response (double refresh = slow save).
        })
      }}
    >
      <label className="grid gap-1 text-xs text-muted-foreground sm:col-span-2">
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
        {v.positions > 1000 && (
          <span role="status" className="text-destructive">
            That is a very large number of positions. Check it before saving.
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
        <input
          aria-label="Opened date"
          type="date"
          className={controlClass}
          value={v.openedDate}
          onChange={(e) => set({ openedDate: e.target.value })}
          required
        />
      </label>
      {v.status === "closed" && (
        <label className="grid gap-1 text-xs text-muted-foreground">
          Closed date
          <input
            aria-label="Closed date"
            type="date"
            className={controlClass}
            value={v.closedDate}
            onChange={(e) => set({ closedDate: e.target.value })}
          />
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
