"use client"

import { lazy, Suspense, useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Building2Icon, EyeIcon, LockIcon, LockOpenIcon, PencilIcon, PlusIcon, SearchIcon } from "lucide-react"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { EmptyState } from "@/components/empty-state"
import { ActionMenu, type MenuAction } from "@/components/records/action-menu"
import { useNavigationPending } from "@/components/navigation-progress"
import { FilterButton } from "@/components/records/filter-button"
import { NextStepButton } from "@/components/records/next-step-button"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { Button, buttonVariants } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import { formatDate } from "@/lib/dates"
import { formatInt } from "@/lib/format"
import {
  candidatesBehind,
  inProgress,
  inView,
  mergeCandidates,
  nextStep,
  stepCounts,
  VACANCY_PAGE,
  VACANCY_VIEW_LABEL,
  VACANCY_VIEWS,
  vacancyState,
  type StepCounts,
  type VacancyCandidate,
  type VacancyView,
} from "@/lib/recruitment/vacancy-view"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { cn } from "@/lib/utils"
import { VacancyEditor, type EmployerChoice } from "./vacancy-dialogs"
import { editValues, emptyVacancy } from "./vacancy-form-values"
import { useVacancyStatus } from "./vacancy-forms"
import { useVacancyLive } from "./vacancy-live"
import { FilledBar, VacancyStatePill, type VacancyRow } from "./vacancy-parts"

const loadJob = () => import("@/components/recruitment/job-dialog")
const JobDialog = lazy(() => loadJob().then((m) => ({ default: m.JobDialog })))

const PATH = "/dashboard/vacancies"
const COLUMNS = "lg:grid lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.5fr)_2.5rem] lg:items-center lg:gap-5"
/** Controls on a row sit above the title's press area, which covers the whole row. */
const ABOVE = "relative z-10"
const LINK = "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
const NONE: StepCounts = { shared: 0, interview: 0, selected: 0, joined: 0, out: 0 }

type Editing = "add" | VacancyRow

export function VacancyList({
  rows: served,
  total = served.length,
  focus,
  focusRow,
  figures,
  view,
  search,
  employerId,
  employerName,
  employers,
  addEmployers,
  emptyText,
  noEmployer,
  today,
  canEdit,
  canDelete,
}: {
  /** The first vacancies of this view, search and employer. */
  rows: VacancyRow[]
  /** How many there are in all. */
  total?: number
  /** From the address: "add", or the id of the vacancy to open. */
  focus?: string
  /** The vacancy to open, which this view may not list. */
  focusRow: VacancyRow | null
  /** Where the candidates of the vacancies in VacancyLive are, for the counts on the tabs. */
  figures: Record<string, StepCounts>
  view: VacancyView
  search: string
  employerId: string
  employerName?: string
  employers: EmployerChoice[]
  addEmployers: EmployerChoice[]
  /** Set when there is no vacancy at all here, whatever the view. */
  emptyText: string | null
  noEmployer: string
  today: string
  canEdit: boolean
  canDelete: boolean
}) {
  const router = useRouter()
  const live = useVacancyLive()
  const listRef = useRef<HTMLDivElement>(null)
  /** `row` is the copy it was opened with: a change can take the vacancy out of the list behind. */
  const [opened, setOpened] = useState<{ id: string; row: VacancyRow | null } | null>(null)
  const [asked, setEditing] = useState<Editing | null>(null)
  const editing: Editing | null = live?.adding ? "add" : asked
  const [seenFocus, setSeenFocus] = useState<string | undefined>(undefined)
  const [typed, setTyped] = useState(search)
  const [seenSearch, setSeenSearch] = useState(search)
  const [loadingMore, startMore] = useTransition()
  useNavigationPending(loadingMore)
  // After the page itself, so that the first vacancy opens at once.
  useEffect(() => void loadJob(), [])

  // `?add=1` from "+ New", `?vacancy=<id>` from other pages.
  if (focus !== seenFocus) {
    setSeenFocus(focus)
    if (focus === "add") {
      if (canEdit) setEditing("add")
    } else if (focus) setOpened({ id: focus, row: focusRow })
  }
  if (search !== seenSearch) {
    setSeenSearch(search)
    setTyped(search)
  }

  // Candidates shared or updated here show at once, until the page itself has caught up.
  const [saved, setSaved] = useState<Record<string, VacancyCandidate[]>>({})
  useRefreshUntilConfirmed(
    router,
    served.some((r) => saved[r.id] && candidatesBehind(r.candidates, saved[r.id])),
    45_000,
  )
  const current = (r: VacancyRow): VacancyRow => {
    const now = live?.list.find((v) => v.id === r.id)
    return { ...r, ...now, candidates: saved[r.id] ? mergeCandidates(r.candidates, saved[r.id]) : r.candidates }
  }
  const added = (live?.added ?? [])
    .filter((v) => !served.some((r) => r.id === v.id))
    .map((v): VacancyRow => ({ ...v, employerArchived: false, candidates: [] }))

  // Typed but not answered yet: narrow what is on screen at once. The server's answer then replaces it.
  const pendingText = typed.trim().toLowerCase()
  const waiting = pendingText !== search.trim().toLowerCase()
  const rows = [...added, ...served]
    .map(current)
    .filter(
      (r) =>
        !live?.deletedIds.has(r.id) &&
        (!employerId || r.employerLeadId === employerId) &&
        inView(view, vacancyState(r, stepCounts(r.candidates))) &&
        (!waiting ||
          !pendingText ||
          [r.title, r.employerName, r.location, r.requirements].some((v) => v.toLowerCase().includes(pendingText))),
    )
  const states = (live?.list ?? [])
    .filter((v) => !employerId || v.employerLeadId === employerId)
    .map((v) => {
      const row = served.find((r) => r.id === v.id)
      return vacancyState(v, row ? stepCounts(current(row).candidates) : (figures[v.id] ?? NONE))
    })

  const find = (id: string, copy: VacancyRow | null) => {
    const row = served.find((r) => r.id === id) ?? added.find((r) => r.id === id) ?? (focusRow?.id === id ? focusRow : copy)
    return row && !live?.deletedIds.has(id) ? current(row) : null
  }
  const open = (row: VacancyRow) => setOpened({ id: row.id, row })

  /** Takes ?add / ?vacancy out of the address, so the same link works again. */
  function dropFocus() {
    const url = new URL(window.location.href)
    if (!url.searchParams.has("add") && !url.searchParams.has("vacancy")) return
    url.searchParams.delete("add")
    url.searchParams.delete("vacancy")
    // Not history.replaceState: the router then loads the whole page again on its next refresh, closing what is open.
    router.replace(`${url.pathname}${url.search}`, { scroll: false })
  }
  function closeEditor() {
    if (editing === "add") dropFocus()
    live?.setAdding(false)
    setEditing(null)
  }
  function closeProfile() {
    setOpened(null)
    dropFocus()
  }
  const shareSaved = (vacancyId: string, share: VacancyCandidate) =>
    setSaved((all) => ({ ...all, [vacancyId]: [share, ...(all[vacancyId] ?? []).filter((c) => c.id !== share.id)] }))

  const viewHref = (v: VacancyView) => {
    const q = new URLSearchParams({ status: v })
    if (search) q.set("q", search)
    if (employerId) q.set("employer", employerId)
    return `${PATH}?${q}`
  }
  const filtered = !!(search || employerId)
  const empty = emptyText !== null && !rows.length && !added.length
  const more = waiting ? 0 : total - served.length
  function showMore() {
    const url = new URL(window.location.href)
    url.searchParams.set("show", String(served.length + VACANCY_PAGE))
    startMore(() => router.replace(`${url.pathname}${url.search}`, { scroll: false }))
  }

  return (
    <section aria-label="Vacancies" className="rounded-2xl border border-border bg-card shadow-card">
      {(!empty || filtered) && (
        <div className="grid gap-3 border-b border-border p-4 sm:p-5">
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <LiveSearchInput
                aria-label="Search vacancies"
                placeholder="Search by job, employer or place…"
                defaultValue={search}
                onTyping={setTyped}
                className={cn(controlClass, "ps-10")}
              />
            </div>
            {/* An archived or unknown employer stays its own option: the list must never silently widen to everyone. */}
            <FilterButton
              filters={[
                {
                  name: "Employer",
                  param: "employer",
                  label: "Filter by employer",
                  value: employerId,
                  options: [
                    { value: "", label: "All employers" },
                    ...(employerId && !employers.some((e) => e.id === employerId)
                      ? [{ value: employerId, label: employerName ?? "Selected employer" }]
                      : []),
                    ...employers.map((e) => ({ value: e.id, label: e.name })),
                  ],
                },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 max-sm:w-full">
              <LinkTabs
                label="Which vacancies to show"
                value={view}
                items={VACANCY_VIEWS.map((v) => ({
                  value: v,
                  label: `${VACANCY_VIEW_LABEL[v]} (${formatInt(states.filter((s) => inView(v, s)).length + (live?.rest.views[v] ?? 0))})`,
                  href: viewHref(v),
                }))}
              />
            </div>
            {filtered && (
              <Link href={PATH} className={cn(LINK, "text-sm font-medium text-primary underline-offset-4 hover:underline sm:ms-auto")}>
                Clear filters
              </Link>
            )}
          </div>
        </div>
      )}

      <div ref={listRef} tabIndex={-1} aria-busy={waiting || undefined} className="outline-none">
        {rows.length > 0 ? (
          <>
            <div
              aria-hidden
              className={cn(COLUMNS, "hidden border-b border-border px-5 py-2.5 text-caption font-medium text-muted-foreground")}
            >
              <span>Vacancy</span>
              <span>Status</span>
              <span>Positions</span>
              <span>Next step</span>
            </div>
            <ul aria-label="Vacancy list" className={cn("divide-y divide-border transition-opacity", waiting && "opacity-60")}>
              {rows.map((r) => (
                <VacancyItem key={r.id} row={r} today={today} canEdit={canEdit && !r.employerArchived} onOpen={open} onEdit={setEditing} />
              ))}
            </ul>
            {more > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-3 border-t border-border p-4 text-body-sm text-muted-foreground">
                Showing {formatInt(rows.length)} of {formatInt(rows.length + more)}
                <Button size="sm" variant="outline" aria-busy={loadingMore || undefined} onClick={showMore}>
                  Show {formatInt(Math.min(VACANCY_PAGE, more))} more
                </Button>
              </div>
            )}
          </>
        ) : waiting ? (
          <p role="status" className="p-10 text-center text-muted-foreground">
            Searching all vacancies…
          </p>
        ) : (
          <EmptyState
            bordered={false}
            title={empty ? (employerId ? "No vacancies for this employer" : "Add your first vacancy") : "No vacancies here"}
            description={
              empty
                ? emptyText
                : view === "needs" && !search
                  ? "Every open vacancy has a candidate in progress."
                  : "Nothing matches this view. Try another word, or show every vacancy."
            }
            action={
              empty && !employerId ? (
                canEdit && <Button onClick={() => setEditing("add")}>Add vacancy</Button>
              ) : (
                <>
                  {empty && canEdit && addEmployers.length > 0 && <Button onClick={() => setEditing("add")}>Add vacancy</Button>}
                  <Link href={`${PATH}?status=all`} className={buttonVariants({ variant: "outline" })}>
                    Show all vacancies
                  </Link>
                </>
              )
            }
          />
        )}
      </div>

      {opened && (
        <Suspense fallback={null}>
          <JobDialog
            key={opened.id}
            row={find(opened.id, opened.row)}
            open={!editing}
            today={today}
            canEdit={canEdit}
            canDelete={canDelete}
            onClose={closeProfile}
            onEdit={() => setEditing(find(opened.id, opened.row))}
            onSaved={(share) => shareSaved(opened.id, share)}
            onDeleted={() => {
              closeProfile()
              // The row that focus would return to is gone.
              requestAnimationFrame(() => listRef.current?.focus({ preventScroll: true }))
            }}
          />
        </Suspense>
      )}
      {editing && (
        <VacancyEditor
          employers={editing === "add" ? addEmployers : employers}
          initial={editing === "add" ? emptyVacancy(addEmployers.length === 1 ? addEmployers[0].id : "") : editValues(editing)}
          employerName={editing === "add" ? undefined : editing.employerName}
          noEmployer={noEmployer}
          onClose={closeEditor}
          onSaved={(vacancy) => {
            const before = editing === "add" ? { employerArchived: false, candidates: [] } : editing
            closeEditor()
            // Straight to its board, where the matching candidates are.
            open({ ...before, ...vacancy })
          }}
        />
      )}
    </section>
  )
}

/** The page's one main action, in its header. */
export function AddVacancyButton() {
  const live = useVacancyLive()
  return (
    <Button size="lg" onClick={() => live?.setAdding(true)}>
      <PlusIcon />
      Add vacancy
    </Button>
  )
}

export function VacancyItem({
  row,
  today,
  canEdit,
  onOpen,
  onEdit,
}: {
  row: VacancyRow
  today: string
  canEdit: boolean
  onOpen: (row: VacancyRow) => void
  onEdit: (row: VacancyRow) => void
}) {
  const { pending, change } = useVacancyStatus({ id: row.id, status: row.status })
  const counts = stepCounts(row.candidates)
  const state = vacancyState(row, counts)
  const next = nextStep(row, row.candidates, today)
  const isOpen = row.status === "open"
  const active = inProgress(counts)
  return (
    <li
      className={cn(
        COLUMNS,
        "relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-3 px-4 py-4 text-sm transition-colors hover:bg-accent/40 sm:px-5",
      )}
    >
      <div className="min-w-0">
        <button
          type="button"
          className="max-w-full cursor-pointer text-left text-base leading-6 font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
          onClick={() => onOpen(row)}
        >
          {row.title}
        </button>
        <p className="truncate text-body-sm text-muted-foreground">{[row.employerName, row.location].filter(Boolean).join(" · ")}</p>
      </div>

      <div className="min-w-0 max-lg:order-3">
        <VacancyStatePill state={state} />
        {active > 0 && (
          <p className="mt-1 text-caption text-muted-foreground">
            {active} candidate{active === 1 ? "" : "s"} in progress
          </p>
        )}
      </div>

      <div className="min-w-0 max-lg:order-4 max-lg:min-w-24">
        <FilledBar joined={counts.joined} positions={row.positions} />
      </div>

      <div className="min-w-0 max-lg:order-5 max-lg:col-span-2">
        {!isOpen ? (
          <span className="text-muted-foreground">
            {row.employerArchived ? "Employer archived" : row.closedDate ? `Closed on ${formatDate(row.closedDate)}` : next.text}
          </span>
        ) : canEdit ? (
          <NextStepButton
            text={pending ? "Saving…" : next.text}
            name={row.title}
            waiting={next.waiting}
            disabled={pending}
            onClick={() => (next.kind === "close" ? void change() : onOpen(row))}
            className="max-lg:min-h-11 max-lg:w-full"
          />
        ) : (
          <span className="line-clamp-2 text-muted-foreground [overflow-wrap:anywhere]">{next.text}</span>
        )}
      </div>

      <div className={cn(ABOVE, "justify-self-end max-lg:order-2")}>
        <ActionMenu
          label={`Actions for ${row.title}`}
          disabled={pending}
          actions={[
            ["View details", EyeIcon, () => onOpen(row)],
            ["View employer", Building2Icon, `/dashboard/employers?lead=${row.employerLeadId}`],
            ...(canEdit
              ? ([
                  ["Edit", PencilIcon, () => onEdit(row)],
                  [isOpen ? "Close vacancy" : "Reopen vacancy", isOpen ? LockIcon : LockOpenIcon, () => void change()],
                ] as MenuAction[])
              : []),
          ]}
        />
      </div>
    </li>
  )
}
