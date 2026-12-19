"use client"

/** Create/edit one vacancy. Plain fields staff already know from the employer record. */
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { today } from "@/lib/dates"
import { saveVacancyAction } from "../recruitment-actions"

export type { VacancyFormValues } from "./vacancy-form-values"
import type { VacancyFormValues } from "./vacancy-form-values"

export function VacancyForm({
  employers,
  initial,
  submitLabel,
}: {
  employers: { id: string; name: string; contactPerson?: string | null; location?: string | null }[]
  initial: VacancyFormValues
  submitLabel: string
}) {
  const [v, setV] = useState(initial)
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
