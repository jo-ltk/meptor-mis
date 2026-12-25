"use client"

/** Create/edit one vacancy. Plain fields staff already know from the employer record. */
import { useEffect, useRef, useState } from "react"
import { ChevronDownIcon, SparklesIcon } from "lucide-react"
import { toast } from "sonner"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Button } from "@/components/ui/button"
import { confirmDialog } from "@/components/confirm-dialog"
import { DayInput } from "@/components/form/day-input"
import { controlClass, textareaClass } from "@/components/ui/control"
import { formatDate, today } from "@/lib/dates"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { readVacancy, type VacancyFields } from "@/lib/recruitment/read-vacancy"
import { answerOf, useAction } from "@/lib/use-action"
import { deleteVacancyAction, readVacancyAction, saveVacancyAction, setVacancyStatusAction } from "../recruitment-actions"

export type { VacancyFormValues } from "./vacancy-form-values"
import { useVacancyLive } from "./vacancy-live"
import { positionsWarning, type VacancyFormValues } from "./vacancy-form-values"
import type { VacancySummary } from "./vacancy-live-state"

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
  const change = () =>
    run(async () => {
      const r = await setVacancyStatusAction({ id, status: next })
      if (!r.ok) return void toast.error(r.error, { id: `vacancy-status-${id}` })
      toast.success(next === "closed" ? "Vacancy closed." : "Vacancy reopened.", { id: `vacancy-status-${id}` })
      live?.statusChanged(id, next, today())
      onDone?.(next)
      recordsChanged()
    })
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
const Name = ({ children, optional }: { children: React.ReactNode; optional?: boolean }) => (
  <span className="font-medium text-foreground">
    {children} {optional && <span className="font-normal text-muted-foreground">(optional)</span>}
  </span>
)

export function VacancyForm({
  employers,
  initial,
  submitLabel,
  currentEmployerName,
  fixedEmployer = false,
  onCancel,
  onSaved,
}: {
  employers: { id: string; name: string; contactPerson?: string | null; location?: string | null }[]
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

  // The fields filled in from the pasted message.
  const [filled, setFilled] = useState<string[]>([])
  // What the form holds once a slow AI answer arrives.
  const now = useRef(v)
  useEffect(() => {
    now.current = v
  }, [v])
  /** Fills only what is still empty. A place that only followed the employer gives way to the one in the message. */
  function fillFrom(found: VacancyFields) {
    const x = now.current
    const patch: Partial<VacancyFormValues> = {}
    const names: string[] = []
    if (found.employerLeadId && !x.employerLeadId) {
      patch.employerLeadId = found.employerLeadId
      names.push("employer")
    }
    if (found.title && !x.title.trim()) {
      patch.title = found.title
      names.push("job title")
    }
    if (found.positions && x.positions === 1) {
      patch.positions = found.positions
      if (found.positions > 1) names.push("positions")
    }
    if (!x.location || x.location === placeOf(x.employerLeadId)) {
      const location = found.location ?? (patch.employerLeadId && placeOf(patch.employerLeadId))
      if (location && location !== x.location) {
        patch.location = location
        names.push("location")
      }
    }
    if (!names.length) return
    set(patch)
    setFilled((all) => [...new Set([...all, ...names])])
  }
  async function readMessage(text: string) {
    if (v.id || text.trim().length < 8) return
    const found = readVacancy(text, fixedEmployer ? [] : employers)
    fillFrom(found)
    if (found.title || now.current.title.trim()) return
    // The rules could not tell the job. The AI may; without it, or when it is busy, the title is typed as usual.
    const more = await answerOf(async () => ({ ok: true as const, data: await readVacancyAction(text.slice(0, 4000)) }), 9_000)
    if (more.ok && now.current.requirements === text) fillFrom(more.data)
  }
  const positionsNote = positionsWarning(v.positions)
  return (
    <form
      className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]"
      // The browser cannot point at a field inside a folded section: the save would do nothing without a word.
      onInvalidCapture={(e) => {
        if (moreRef.current?.contains(e.target as Node)) moreRef.current.open = true
      }}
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
      }}
    >
      <label className={`${LABEL} sm:col-span-2`}>
        <Name optional>What are they looking for?</Name>
        <textarea
          aria-label="Requirement details"
          className={textareaClass}
          rows={v.id ? 3 : 4}
          value={v.requirements}
          onChange={(e) => {
            const text = e.target.value
            // A jump in length is a paste or a drop, not typing.
            const pasted = text.length - v.requirements.length > 15
            set({ requirements: text })
            if (pasted) void readMessage(text)
          }}
          onBlur={() => !v.title.trim() && void readMessage(v.requirements)}
          maxLength={4000}
          placeholder={
            v.id
              ? "e.g. BSc Nursing, 2 years ICU experience, Malayalam speaking"
              : "Paste the employer's WhatsApp or e-mail message here, or type it"
          }
        />
        {filled.length ? (
          <span role="status" className="flex items-start gap-1.5 text-caption text-primary">
            <SparklesIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            Filled in from the message: {filled.join(", ")}. Check before you save.
          </span>
        ) : (
          <span className="text-caption text-muted-foreground">
            {v.id
              ? "Skills, experience and salary. Used to find good matches."
              : "The form fills itself from this, and it is used to find good matches."}
          </span>
        )}
      </label>
      {!fixedEmployer && (
        <div className={`${LABEL} sm:col-span-2`}>
          <Name>Which employer is hiring?</Name>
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
              ...employers.map((x) => {
                const more = [x.contactPerson, x.location].filter(Boolean).join(" · ")
                return { value: x.id, label: more ? `${x.name} (${more})` : x.name }
              }),
            ]}
          />
        </div>
      )}
      <label className={LABEL}>
        <Name>Job title</Name>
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
      <label className={LABEL}>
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
      <label className={`${LABEL} sm:col-span-2`}>
        <Name optional>Location</Name>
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
