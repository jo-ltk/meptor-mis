"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import {
  CalendarClockIcon,
  CalendarPlusIcon,
  ChevronDownIcon,
  EyeIcon,
  FileTextIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  RouteIcon,
  SearchIcon,
  Share2Icon,
  UserRoundIcon,
  XIcon,
} from "lucide-react"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import type { CvAutofillAvailability } from "@/components/candidates/cv-autofill"
import { EmptyState } from "@/components/empty-state"
import { RecordAvatar } from "@/components/records/record-parts"
import { UrlSelect } from "@/components/records/url-select"
import { ViewTabs } from "@/components/records/view-tabs"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { controlClass } from "@/components/ui/control"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { followableCategories } from "@/lib/domain"
import { useRecordsChanged } from "@/lib/query/records-changed"
import {
  CANDIDATE_SORT_LABEL,
  CANDIDATE_SORTS,
  CANDIDATE_VIEW_LABEL,
  CANDIDATE_VIEWS,
  UNASSIGNED,
  type CandidateQuery,
  type CandidateRow,
  type CandidateStage,
  type CandidateView,
} from "@/lib/recruitment/candidate-view"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { cn } from "@/lib/utils"
import { candidateDetailQuery, rowOfDetail, type CandidateDetail } from "./candidate-detail"
import type { CandidateSuggestions } from "./candidate-fields"
import { CandidateProfile, type ProfileTab } from "./candidate-profile"
import { FollowUpDialog, StageDialog } from "./candidate-quick-dialogs"
import { FollowUpText } from "./follow-up-text"

const PATH = "/dashboard/candidates"
const COLUMNS =
  "@4xl:grid @4xl:grid-cols-[minmax(0,1.6fr)_minmax(9.5rem,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_2.5rem] @4xl:items-center @4xl:gap-4"
/** Controls on a row sit above the name's press area, which covers the whole row. */
const ABOVE = "relative z-10"
const LINK = "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"

type Opened = { id: string; name?: string; tab?: ProfileTab; edit?: boolean; nonce: number }
type Quick = { kind: "stage" | "follow-up"; row: CandidateRow }

export function CandidateList({
  rows: served,
  archived,
  archivedNote,
  total,
  query,
  counts,
  stages,
  owners,
  period,
  params,
  today,
  overdueIncludesOnHold,
  focusId,
  suggestions,
  cvAutofill,
  canEdit,
  canArchive,
  pager,
}: {
  rows: CandidateRow[]
  archived: CandidateRow[]
  archivedNote: string
  total: number
  query: CandidateQuery
  counts: Record<CandidateView, number>
  stages: CandidateStage[]
  owners: string[]
  /** Set when the list is limited to one period (opened from a report). */
  period: string | null
  /** The page's own query string, for links that keep the other filters. */
  params: Record<string, string>
  today: string
  overdueIncludesOnHold: boolean
  focusId?: string
  suggestions: CandidateSuggestions
  cvAutofill: CvAutofillAvailability
  canEdit: boolean
  canArchive: boolean
  pager: React.ReactNode
}) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const recordsChanged = useRecordsChanged()
  const listRef = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<Opened | null>(null)
  const [quick, setQuick] = useState<Quick | null>(null)
  const [seenFocus, setSeenFocus] = useState<string | undefined>(undefined)
  const [typed, setTyped] = useState(query.search)
  const [seenSearch, setSeenSearch] = useState(query.search)

  // `?lead=<id>`: links from search, vacancies, follow-ups, the assistant and a candidate just added.
  if (focusId !== seenFocus) {
    setSeenFocus(focusId)
    if (focusId) setOpened({ id: focusId, name: served.find((r) => r.id === focusId)?.name, nonce: 0 })
  }
  if (query.search !== seenSearch) {
    setSeenSearch(query.search)
    setTyped(query.search)
  }

  // A saved change shows at once; the copy with the later version wins until the page itself has caught up.
  const [latest, setLatest] = useState<Record<string, CandidateRow>>({})
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [seenRows, setSeenRows] = useState(served)
  if (served !== seenRows) {
    setSeenRows(served)
    if (hidden.size) setHidden(unconfirmedHides(hidden, served))
  }
  const behind = served.some((r) => hidden.has(r.id) || (latest[r.id]?.version ?? "") > r.version)
  useRefreshUntilConfirmed(router, behind, 45_000)
  const current = (r: CandidateRow) => ((latest[r.id]?.version ?? "") > r.version ? latest[r.id] : r)
  const keep = (row: CandidateRow) => setLatest((x) => ({ ...x, [row.id]: row }))

  // Typed but not answered yet: narrow what is on screen at once. The server's answer then replaces it.
  const pendingText = typed.trim().toLowerCase()
  const waiting = pendingText !== query.search.toLowerCase()
  const digits = /^\+?[0-9\s().\-/]+$/.test(pendingText) ? pendingText.replace(/\D/g, "") : ""
  const rows = served
    .filter((r) => !hidden.has(r.id))
    .map(current)
    .filter(
      (r) =>
        !waiting ||
        !pendingText ||
        [r.name, r.jobRole, r.location, r.assignedTo, r.stage, r.externalId].some((v) => v?.toLowerCase().includes(pendingText)) ||
        (digits.length >= 4 && !!r.phone?.replace(/\D/g, "").includes(digits)),
    )

  const openProfile = (row: CandidateRow, more: Pick<Opened, "tab" | "edit"> = {}) =>
    setOpened((o) => ({ id: row.id, name: row.name, ...more, nonce: (o?.nonce ?? 0) + 1 }))
  const prefetch = (id: string) => void queryClient.prefetchQuery(candidateDetailQuery(id))

  function closeProfile() {
    setOpened(null)
    const url = new URL(window.location.href)
    if (!url.searchParams.has("lead")) return
    // Not router.replace: that could serve the kept copy of the plain list and move the scroll position.
    url.searchParams.delete("lead")
    window.history.replaceState(null, "", `${url.pathname}${url.search}`)
    router.refresh()
  }

  /** After a quick action: the row, the open profile and everything else that shows this candidate. */
  function savedQuick(row: CandidateRow) {
    keep(row)
    queryClient.setQueryData<CandidateDetail | null>(candidateDetailQuery(row.id).queryKey, (d) =>
      d ? { ...d, lead: { ...d.lead, stageId: row.stageId, stage: row.stage, nextFollowUp: row.nextFollowUp, version: row.version } } : d,
    )
    recordsChanged()
  }

  const href = (change: Record<string, string | null>) => {
    const q = new URLSearchParams(params)
    for (const k of ["lead", "lcursor"]) q.delete(k)
    for (const [k, v] of Object.entries(change))
      if (v) q.set(k, v)
      else q.delete(k)
    const qs = q.toString()
    return qs ? `${PATH}?${qs}` : PATH
  }
  const filtered = !!(query.search || query.stageId || query.owner || query.view !== "all" || period)
  const empty = counts.all === 0 && !filtered
  const isDue = (r: CandidateRow) => (followableCategories(overdueIncludesOnHold) as string[]).includes(r.stageCategory)
  const rowProps = { canEdit, isDue, today, onPrefetch: prefetch, onOpen: openProfile, onQuick: setQuick }

  return (
    <>
      <section aria-label="Candidates" className="@container rounded-2xl border border-border bg-card shadow-card">
        {!empty && (
          <div className="grid gap-3 border-b border-border p-4 sm:p-5">
            <div className="grid gap-3 @4xl:grid-cols-[minmax(0,1fr)_auto]">
              <div className="relative min-w-0">
                <SearchIcon
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <LiveSearchInput
                  aria-label="Search candidates"
                  placeholder="Search by name, phone, position…"
                  defaultValue={query.search}
                  onTyping={setTyped}
                  className={cn(controlClass, "ps-10")}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 @4xl:flex">
                <UrlSelect
                  param="stage"
                  label="Filter by stage"
                  value={query.stageId ? String(query.stageId) : ""}
                  options={[
                    { value: "", label: "Any stage" },
                    ...stages.map((x) => ({ value: String(x.id), label: `${x.label} (${x.count})` })),
                  ]}
                  className="@4xl:w-40"
                />
                <UrlSelect
                  param="owner"
                  label="Filter by assigned person"
                  value={query.owner}
                  options={[
                    { value: "", label: "Anyone" },
                    { value: UNASSIGNED, label: "Not assigned" },
                    ...owners.map((x) => ({ value: x, label: x })),
                  ]}
                  className="@4xl:w-40"
                />
                <UrlSelect
                  param="sort"
                  label="Sort candidates"
                  value={query.sort === "newest" ? "" : query.sort}
                  options={CANDIDATE_SORTS.map((x) => ({ value: x === "newest" ? "" : x, label: CANDIDATE_SORT_LABEL[x] }))}
                  className="max-sm:col-span-2 @4xl:w-44"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 max-sm:w-full">
                <ViewTabs
                  label="Which candidates to show"
                  value={query.stageId && query.view === "all" ? "" : query.view}
                  items={CANDIDATE_VIEWS.map((v) => ({
                    value: v,
                    label: CANDIDATE_VIEW_LABEL[v],
                    count: counts[v],
                    attention: v === "due",
                    href: href({ view: v === "all" ? null : v, stage: null }),
                  }))}
                />
              </div>
              {period && (
                <Link
                  href={href({ period: null, from: null, to: null, scope: null })}
                  className={cn(LINK, "inline-flex h-9 items-center gap-1.5 rounded-full border border-primary px-3 text-sm font-medium")}
                >
                  Enquired {period}
                  <XIcon aria-hidden className="size-3.5" />
                  <span className="sr-only">(show all dates)</span>
                </Link>
              )}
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
                <span>Candidate</span>
                <span>Phone</span>
                <span>Stage</span>
                <span>Assigned to</span>
                <span>Next follow-up</span>
              </div>
              <ul aria-label="Candidate list" className={cn("divide-y divide-border transition-opacity", waiting && "opacity-60")}>
                {rows.map((r) => (
                  <CandidateItem key={r.id} row={r} {...rowProps} />
                ))}
              </ul>
            </>
          ) : waiting ? (
            <p role="status" className="p-10 text-center text-muted-foreground">
              Searching all candidates…
            </p>
          ) : (
            <EmptyState
              bordered={false}
              title={empty ? "Add your first candidate" : "No candidates found"}
              description={
                empty
                  ? canEdit
                    ? "Enter one by hand, or bring in your existing list from Excel."
                    : "Candidates appear here as soon as a manager adds them."
                  : "Try another name or number, or clear the filters to see everyone."
              }
              action={
                empty ? (
                  canEdit && (
                    <>
                      <Link href={`${PATH}/new`} className={buttonVariants()}>
                        Add candidate
                      </Link>
                      <Link href="/dashboard/imports" className={buttonVariants({ variant: "outline" })}>
                        Import from Excel
                      </Link>
                    </>
                  )
                ) : (
                  <Link href={PATH} className={buttonVariants({ variant: "outline" })}>
                    Show all candidates
                  </Link>
                )
              }
            />
          )}
        </div>

        {total > 0 && <div className="border-t border-border px-4 pb-4 sm:px-5">{pager}</div>}

        {archived.length > 0 && (
          <section aria-label="Archived matches" className="border-t border-border">
            <div className="px-4 pt-5 pb-3 sm:px-5">
              <h2 className="text-label font-semibold">Archived matches</h2>
              <p className="text-caption text-muted-foreground">{archivedNote}</p>
            </div>
            <ul className="divide-y divide-border border-t border-border">
              {archived.map((r) => (
                <CandidateItem key={r.id} row={r} {...rowProps} canEdit={false} />
              ))}
            </ul>
          </section>
        )}
      </section>
      {opened && (
        <CandidateProfile
          key={`${opened.id}:${opened.nonce}`}
          id={opened.id}
          name={opened.name}
          open={!quick}
          initialTab={opened.tab}
          startEditing={opened.edit}
          today={today}
          stages={stages}
          suggestions={suggestions}
          cvAutofill={cvAutofill}
          canEdit={canEdit}
          canArchive={canArchive}
          onClose={closeProfile}
          onStage={(row) => setQuick({ kind: "stage", row })}
          onFollowUp={(row) => setQuick({ kind: "follow-up", row })}
          onSaved={keep}
          onArchived={(id) => {
            setHidden((h) => new Set(h).add(id))
            closeProfile()
            router.refresh()
            // The row that focus would return to is gone.
            requestAnimationFrame(() => listRef.current?.focus({ preventScroll: true }))
          }}
        />
      )}
      {quick?.kind === "stage" && (
        <StageDialog candidate={quick.row} stages={stages} today={today} onClose={() => setQuick(null)} onSaved={savedQuick} />
      )}
      {quick?.kind === "follow-up" && (
        <FollowUpDialog
          candidate={quick.row}
          today={today}
          onClose={() => setQuick(null)}
          onSaved={savedQuick}
          onCompleted={(id) => {
            recordsChanged()
            void queryClient
              .fetchQuery({ ...candidateDetailQuery(id), staleTime: 0 })
              .then((d) => d && keep(rowOfDetail(d, stages)))
              .catch(() => router.refresh())
          }}
        />
      )}
    </>
  )
}

function CandidateItem({
  row,
  canEdit,
  isDue,
  today,
  onPrefetch,
  onOpen,
  onQuick,
}: {
  row: CandidateRow
  canEdit: boolean
  isDue: (row: CandidateRow) => boolean
  today: string
  onPrefetch: (id: string) => void
  onOpen: (row: CandidateRow, more?: Pick<Opened, "tab" | "edit">) => void
  onQuick: (quick: Quick) => void
}) {
  const finished = row.stageCategory === "won" || row.stageCategory === "lost"
  const followUp = row.nextFollowUp ? (
    <FollowUpText date={row.nextFollowUp} today={today} due={isDue(row)} />
  ) : (
    <span className="text-muted-foreground">{finished ? "Not needed" : "Not planned"}</span>
  )
  return (
    <li
      className={cn(
        COLUMNS,
        "relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-4 text-sm transition-colors hover:bg-accent/40 sm:px-5 @4xl:py-3",
      )}
    >
      <div className="flex min-w-0 items-center gap-3 @max-4xl:pe-1">
        <RecordAvatar name={row.name} />
        <div className="min-w-0">
          <button
            type="button"
            className="max-w-full cursor-pointer text-left font-medium [overflow-wrap:anywhere] outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
            onMouseEnter={() => onPrefetch(row.id)}
            onFocus={() => onPrefetch(row.id)}
            onClick={() => onOpen(row)}
          >
            {row.name}
          </button>
          <p className="truncate text-body-sm text-muted-foreground">{row.jobRole || "No position added"}</p>
        </div>
      </div>

      <div className="min-w-0 @max-4xl:order-3 @max-4xl:col-span-2">
        {row.phone ? (
          <a
            href={`tel:${row.phone.replace(/[^\d+]/g, "")}`}
            className={cn(
              ABOVE,
              LINK,
              "inline-flex max-w-full items-center gap-2 tabular-nums underline-offset-4 hover:text-primary hover:underline @max-4xl:min-h-9",
            )}
          >
            <PhoneIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{row.phone}</span>
          </a>
        ) : (
          <span className="text-muted-foreground">No phone</span>
        )}
      </div>

      <div className="min-w-0 @max-4xl:order-4">
        {canEdit ? (
          <button
            type="button"
            aria-label={`Change stage of ${row.name}. Now: ${row.stage}`}
            title="Change stage"
            onClick={() => onQuick({ kind: "stage", row })}
            className={cn(
              ABOVE,
              LINK,
              "group/stage inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full @max-4xl:min-h-9",
            )}
          >
            <StageBadge label={row.stage} category={row.stageCategory} />
            <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground group-hover/stage:text-foreground" />
          </button>
        ) : (
          <StageBadge label={row.stage} category={row.stageCategory} />
        )}
      </div>

      <div className="flex min-w-0 items-center gap-1.5 @max-4xl:order-5 @max-4xl:justify-end">
        <UserRoundIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground @4xl:hidden" />
        <span className="sr-only">Assigned to </span>
        <span className={cn("truncate", !row.assignedTo && "text-muted-foreground")}>{row.assignedTo || "Not assigned"}</span>
      </div>

      <div className="min-w-0 @max-4xl:order-6 @max-4xl:col-span-2">
        {canEdit && !finished ? (
          <button
            type="button"
            aria-label={row.nextFollowUp ? `Follow-up with ${row.name}` : `Plan a follow-up with ${row.name}`}
            onClick={() => onQuick({ kind: "follow-up", row })}
            className={cn(
              ABOVE,
              LINK,
              "inline-flex max-w-full cursor-pointer items-center gap-2 text-left hover:text-primary @max-4xl:min-h-9",
            )}
          >
            <CalendarClockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            {row.nextFollowUp ? followUp : <span className="text-primary underline-offset-4 hover:underline">Plan follow-up</span>}
          </button>
        ) : (
          <span className="inline-flex items-center gap-2">
            <CalendarClockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            {followUp}
          </span>
        )}
      </div>

      <div className={cn(ABOVE, "justify-self-end @max-4xl:order-2")}>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.name}`} />}>
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52 [&_[role=menuitem]]:min-h-10 sm:[&_[role=menuitem]]:min-h-8">
            <DropdownMenuItem onClick={() => onOpen(row)}>
              <EyeIcon />
              View details
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onOpen(row, { tab: "history" })}>
              <FileTextIcon />
              View history
            </DropdownMenuItem>
            {canEdit && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onOpen(row, { edit: true })}>
                  <PencilIcon />
                  Edit, or fill from a CV
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onQuick({ kind: "stage", row })}>
                  <RouteIcon />
                  Change stage
                </DropdownMenuItem>
                {!finished && (
                  <DropdownMenuItem onClick={() => onQuick({ kind: "follow-up", row })}>
                    <CalendarPlusIcon />
                    {row.nextFollowUp ? "Follow-up" : "Plan follow-up"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => onOpen(row, { tab: "cvs" })}>
                  <Share2Icon />
                  Share CV
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}
