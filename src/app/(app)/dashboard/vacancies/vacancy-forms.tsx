"use client"

/** Create/edit one vacancy. Plain fields staff already know from the employer record. */
import { useRef, useState } from "react"
import { ChevronDownIcon } from "lucide-react"
import { toast } from "sonner"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Button } from "@/components/ui/button"
import { confirmDialog } from "@/components/confirm-dialog"
import { DropToFill } from "@/components/drop-to-fill/drop-to-fill"
import { DayInput } from "@/components/form/day-input"
import { FillTag, markOf, type FillMarks } from "@/components/form/fill-mark"
import { controlClass, textareaClass } from "@/components/ui/control"
import { formatDate, today } from "@/lib/dates"
import { readVacancyText } from "@/lib/drop-to-fill/readers"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { VACANCY_TITLE_LABEL } from "@/lib/recruitment/vacancy-view"
import { useAction } from "@/lib/use-action"
import { deleteVacancyAction, findEmployersAction, saveVacancyAction, setVacancyStatusAction } from "../recruitment-actions"

export type { VacancyFormValues } from "./vacancy-form-values"
import { useVacancyLive } from "./vacancy-live"
import { positionsWarning, type VacancyFormValues } from "./vacancy-form-values"
import type { VacancySummary } from "./vacancy-live-state"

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

const saveAnyway = (description: string, confirmLabel: string) =>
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
      live?.statusChanged(id, next, today())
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

const LABEL = "grid min-w-0 content-start gap-1.5"
const Name = ({ children, optional, mark }: { children: React.ReactNode; optional?: boolean; mark?: "check" | "filled" }) => (
  <span className="flex items-baseline justify-between gap-2 font-medium text-foreground">
    <span>
      {children} {optional && <span className="font-normal text-muted-foreground">(optional)</span>}
    </span>
    {mark && <FillTag mark={mark} />}
  </span>
)

export function VacancyForm({
  employers: served,
  moreEmployers = false,
  initial,
  submitLabel,
  currentEmployerName,
  fixedEmployer = false,
  onCancel,
  onSaved,
}: {
  employers: EmployerChoice[]
  /** `employers` are only the first ones; the others are found by searching. */
  moreEmployers?: boolean
  initial: VacancyFormValues
  submitLabel: string
  /** Edit form: the vacancy's own employer name, shown even when that employer is no longer in the active list. */
  currentEmployerName?: string
  /** Opened inside one employer's record: that employer is not asked for again. */
  fixedEmployer?: boolean
  onCancel?: () => void
  /** After a save, for a form that closes itself. */
  onSaved?: (vacancy: VacancySummary) => void
}) {
  const [v, setV] = useState(initial)
  const [found, setFound] = useState<EmployerChoice[]>([])
  const employers = [...served, ...found.filter((x) => !served.some((e) => e.id === x.id))]
  const keep = (list: EmployerChoice[]) => {
    setFound((all) => [...all.filter((x) => !list.some((e) => e.id === x.id)), ...list])
    return list
  }
  const submissionKey = useRef<string>(undefined)
  const moreRef = useRef<HTMLDetailsElement>(null)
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
  const placeOf = (id: string) => employers.find((x) => x.id === id)?.location ?? ""

  const [marks, setMarks] = useState<FillMarks>({})
  // The drop box starts empty again for the next vacancy.
  const [saves, setSaves] = useState(0)
  const mark = (name: string, value: string) => markOf(marks, name, value)
  /** What the box holds for a field: one position is what the form opens with, not something somebody entered. */
  const current = { ...v, positions: v.positions > 1 || marks.positions ? String(v.positions || "") : "" }
  function fill(values: Record<string, string>, check: string[], back: Record<string, string>) {
    const { positions, ...rest } = { ...values, ...back }
    set({ ...rest, ...(positions === undefined ? {} : { positions: Number(positions) || 1 }) })
    setMarks((all) => ({
      ...Object.fromEntries(Object.entries(all).filter(([name]) => !(name in back))),
      ...Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value, check: check.includes(name) }])),
    }))
  }
  const positionsNote = positionsWarning(v.positions)
  async function save(confirmDuplicate = false): Promise<void> {
    const second: { text?: string } = {}
    await run(async () => {
      const sent = v.status === "closed" && !v.closedDate ? { ...v, closedDate: today() } : v
      const r = await saveVacancyAction({ ...sent, confirmDuplicate, submissionKey: (submissionKey.current ??= crypto.randomUUID()) })
      if (!r.ok && r.fields?.confirmDuplicate) return void (second.text = r.fields.confirmDuplicate)
      if (!r.ok) return void toast.error(r.error, { id: "vacancy-validation" })
      toast.dismiss("vacancy-validation")
      submissionKey.current = undefined // the next vacancy typed here is a new one
      toast.success(v.id ? "Vacancy updated." : "Vacancy created.")
      if (!v.id) {
        setV({ ...initial, title: "", requirements: "", location: "" })
        setMarks({})
        setSaves((n) => n + 1)
      }
      const vacancy = {
        ...sent,
        id: r.data.id,
        employerName: employers.find((x) => x.id === v.employerLeadId)?.name ?? currentEmployerName ?? "",
      }
      // Listed and counted now; relying on the action's own response left the header at 0 and the list empty until a reload.
      live?.saved(vacancy)
      recordsChanged()
      onSaved?.(vacancy)
    })
    if (second.text && (await saveAnyway(second.text, v.id ? "Save anyway" : "Add anyway"))) await save(true)
  }
  return (
    <form
      className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]"
      // The browser cannot point at a field inside a folded section: the save would do nothing without a word.
      onInvalidCapture={(e) => {
        if (moreRef.current?.contains(e.target as Node)) moreRef.current.open = true
      }}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {!v.id && (
        <DropToFill
          key={saves}
          compact
          section="vacancy"
          className="sm:col-span-2"
          read={async ({ text }) => {
            const known = moreEmployers ? keep(await findEmployers({ text: text.slice(0, 20_000) }).catch(() => [])) : employers
            const read = readVacancyText(text, fixedEmployer ? [] : known)
            return { ...read, values: { ...read.values, positions: read.values.positions ?? undefined } }
          }}
          current={current}
          // A place that only followed the employer gives way to the one in the message.
          replaceable={{ location: placeOf(v.employerLeadId) }}
          onFill={fill}
        />
      )}
      <label data-filled={mark("requirements", v.requirements)} className={`${LABEL} sm:col-span-2`}>
        <Name optional mark={mark("requirements", v.requirements)}>
          What are they looking for?
        </Name>
        <textarea
          aria-label="Requirement details"
          className={textareaClass}
          rows={3}
          value={v.requirements}
          onChange={(e) => set({ requirements: e.target.value })}
          maxLength={4000}
          placeholder="e.g. BSc Nursing, 2 years ICU experience, Malayalam speaking"
        />
        <span className="text-caption text-muted-foreground">Skills, experience and salary. Used to find good matches.</span>
      </label>
      {!fixedEmployer && (
        <div data-filled={mark("employerLeadId", v.employerLeadId)} className={`${LABEL} sm:col-span-2`}>
          <Name mark={mark("employerLeadId", v.employerLeadId)}>Which employer is hiring?</Name>
          <AppDropdown
            aria-label="Employer"
            value={v.employerLeadId}
            placeholder="Choose employer"
            onChange={(employerLeadId) => {
              // Usually the job is where the employer is; a place typed by hand is kept.
              const follows = !v.id && (!v.location || v.location === placeOf(v.employerLeadId))
              set({ employerLeadId, ...(follows ? { location: placeOf(employerLeadId) } : {}) })
            }}
            options={[
              ...(missingEmployer ? [{ value: v.employerLeadId, label: `${currentEmployerName ?? "Current employer"} (archived)` }] : []),
              // Those served, and the one chosen after a search.
              ...employers.filter((x) => served.includes(x) || x.id === v.employerLeadId).map(employerOption),
            ]}
            search={moreEmployers ? async (search) => keep(await findEmployers({ search })).map(employerOption) : undefined}
          />
        </div>
      )}
      <label data-filled={mark("title", v.title)} className={LABEL}>
        <Name mark={mark("title", v.title)}>{VACANCY_TITLE_LABEL}</Name>
        <input
          aria-label={VACANCY_TITLE_LABEL}
          className={controlClass}
          value={v.title}
          autoCorrect="off"
          onChange={(e) => set({ title: e.target.value })}
          maxLength={180}
          placeholder="e.g. Staff Nurse"
          required
        />
      </label>
      <label data-filled={mark("positions", current.positions)} className={LABEL}>
        <Name>Positions</Name>
        <input
          aria-label="Positions"
          type="number"
          inputMode="numeric"
          min={1}
          max={10000}
          className={controlClass}
          value={v.positions || ""}
          onChange={(e) => set({ positions: Number(e.target.value) })}
          required
        />
      </label>
      {positionsNote && (
        <p role="status" className="-mt-2 text-destructive sm:col-span-2">
          {positionsNote}
        </p>
      )}
      <label data-filled={mark("location", v.location)} className={`${LABEL} sm:col-span-2`}>
        <Name optional mark={mark("location", v.location)}>
          Location
        </Name>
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
      <details ref={moreRef} className="group/more rounded-xl border border-border bg-muted/30 sm:col-span-2">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-2.5 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="font-medium">Status and dates</span>
          <span className="ms-auto text-body-sm text-muted-foreground">
            {v.status === "open" ? "Open" : "Closed"}
            {v.openedDate && ` · opened ${formatDate(v.openedDate)}`}
          </span>
          <ChevronDownIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open/more:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <div className="grid gap-4 px-4 pt-2 pb-4 sm:grid-cols-2">
          <div className={LABEL}>
            <Name>Status</Name>
            <AppDropdown
              aria-label="Status"
              value={v.status}
              onChange={(status) => set({ status })}
              options={[
                { value: "open", label: "Open" },
                { value: "closed", label: "Closed" },
              ]}
            />
          </div>
          <label className={LABEL}>
            <Name>Opened on</Name>
            <DayInput
              aria-label="Opened date"
              className={controlClass}
              value={v.openedDate}
              onChange={(openedDate) => set({ openedDate })}
              required
            />
          </label>
          {v.status === "closed" && (
            <label className={LABEL}>
              <Name>Closed on</Name>
              <DayInput
                aria-label="Closed date"
                className={controlClass}
                value={v.closedDate}
                onChange={(closedDate) => set({ closedDate })}
              />
            </label>
          )}
        </div>
      </details>
      <div className="flex justify-end gap-2 border-t border-border pt-4 sm:col-span-2">
        {onCancel && (
          <Button type="button" size="lg" variant="outline" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" size="lg" disabled={pending} aria-busy={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  )
}
