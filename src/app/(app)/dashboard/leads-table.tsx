"use client"

import { originText, stageEventText } from "@/lib/stage-history"
import { heldDetail } from "@/lib/held-detail"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { DataTable, SortHeader } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import { OverdueBadge, overdueStrip } from "@/components/sdk/overdue-badge"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Button } from "@/components/ui/button"
import { CvAutofill, type CvAutofillAvailability } from "@/components/candidates/cv-autofill"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog"
import { BriefcaseIcon, ContactIcon, MailIcon, PhoneIcon, UserIcon, XIcon } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { daysBetween, formatDate, today } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import {
  HR_CONSULTATION_STATUSES,
  HR_CONVERSION_STATUSES,
  HR_FOLLOW_UP_STATUSES,
  HR_PROPOSAL_AGREEMENT_STATUSES,
  PLATFORM_LABEL,
  type LeadType,
  type Platform,
} from "@/lib/domain"
import { confirmWithReason } from "@/components/confirm-dialog"
import { LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { isContactSearch } from "@/lib/contact-search"
import { answerOf } from "@/lib/use-action"
import {
  DateField,
  FormSection,
  SelectField,
  SubmitButton,
  TextareaField,
  TextField,
  ValidatedForm,
  validators,
  confirmDiscard,
} from "@/components/form/form-kit"
import { PHONE_TYPING, phoneProblem } from "@/lib/phone"
import { archiveLead, getLeadDetail, updateRecruitmentLead } from "./leads-actions"
import { CandidateJobs } from "@/components/recruitment/candidate-jobs"
import { EmployerJobs } from "@/components/recruitment/employer-jobs"
import { useLeadSearchTyped } from "./lead-search"
import { useFiguresPending, useLeadEdited, useLeadRemoved } from "./lead-figures"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { unconfirmedHides, useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"

export type LeadRow = {
  id: string
  externalId: string | null
  name: string
  enquiryDate: string
  platform: string
  source: string | null
  stage: string
  stageCategory: string
  assignedTo: string | null
  location: string | null
  nextFollowUp: string | null
  overdue: boolean
  /** Days past the follow-up date when overdue (null otherwise). */
  overdueDays: number | null
  extra1: string | number | null
  extra2: string | null
  /** Archived search matches, shown in their own table and labelled as such (never in the plain list). */
  archived?: boolean
}

type Detail = Extract<Awaited<ReturnType<typeof getLeadDetail>>, { ok: true }>["data"]

/**
 * Lead details are kept in the session's query cache: reopening a lead within LEAD_DETAIL_FRESH_MS shows it without asking
 * the server again; after that the cached copy is shown at once and re-checked. Saving or archiving drops the entry, and
 * an edit made from an older copy is still refused by the server (the `version` token), so a cached copy can never
 * overwrite newer data.
 */
const LEAD_DETAIL_FRESH_MS = 30_000
const leadDetailKey = (id: string) => ["lead-detail", id] as const

/** The lead shown in the side sheet. Opened from the table (full row) or from a `?lead=<id>` link (id only). */
type Opened = { id: string; name?: string; externalId?: string | null; enquiryDate?: string; stage?: string }

export function LeadsTable({
  data,
  type,
  focusLeadId,
  canEdit = false,
  canArchive = false,
  cvAutofill,
  search = "",
  pageSize = 20,
}: {
  data: LeadRow[]
  type: LeadType
  focusLeadId?: string
  canEdit?: boolean
  canArchive?: boolean
  /** Candidates only: whether "Auto-fill from CV" is offered in the edit form (undefined hides it). */
  cvAutofill?: CvAutofillAvailability
  /** The search the server already applied to `data` (lower-case `?q=`). */
  search?: string
  /** Rows per table page: the server page size, so the table and the server pager never disagree. */
  pageSize?: number
}) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const removeFromFigures = useLeadRemoved()
  const editedInFigures = useLeadEdited()
  const recordsChanged = useRecordsChanged()
  const [open, setOpen] = useState<Opened | null>(null)
  /** The open record has unsaved changes / the "leave without saving?" popup is showing. */
  const unsaved = useRef(false)
  const askingToLeave = useRef(false)
  const [seenFocus, setSeenFocus] = useState<string | undefined>(undefined)
  const [archiving, setArchiving] = useState(false)
  const tableRef = useRef<HTMLDivElement>(null)
  // Rows archived or edited in this dialog update at once; the server refresh then confirms the same state
  // (before, the archived row / old stage stayed listed until the refresh landed).
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set())
  const [rowOverrides, setRowOverrides] = useState<Record<string, Partial<LeadRow>>>({})
  // Typed but not yet answered by the server: narrow the rows on screen by the same text fields at once.
  const typed = (useLeadSearchTyped() ?? search).trim().toLowerCase()
  const searching = typed !== search
  const pendingSearch = searching ? typed : ""
  // Rows on screen cannot be narrowed honestly when the new query is an exact phone / e-mail (the list does not carry
  // contact details) or when the search was cleared (they belong to the old query): show "Searching…" instead of
  // stale rows until the server answers.
  const hideStale = searching && (!typed || isContactSearch(typed))
  const visibleData = useMemo(
    () =>
      data
        .filter((r) => !hideStale && !hiddenIds.has(r.id))
        .filter(
          (r) =>
            !pendingSearch ||
            [r.name, r.externalId, r.stage, r.source, r.assignedTo, r.location, r.extra1].some((v) =>
              String(v ?? "")
                .toLowerCase()
                .includes(pendingSearch),
            ),
        )
        .map((r) => (rowOverrides[r.id] ? { ...r, ...rowOverrides[r.id] } : r)),
    [data, hiddenIds, rowOverrides, pendingSearch, hideStale],
  )
  // A hide/override is only confirmed when fresh server rows no longer contain the
  // archived row (or already show the edited values). Clearing on ANY new payload
  // let a stale refresh resurrect the archived row and left the KPI cards above
  // (same payload) counting it until a manual reload. Keep refreshing until the
  // payload confirms, like income/users (useRefreshUntilConfirmed).
  const [seenData, setSeenData] = useState(data)
  if (data !== seenData) {
    setSeenData(data)
    if (hiddenIds.size) setHiddenIds(unconfirmedHides(hiddenIds, data))
    if (Object.keys(rowOverrides).length)
      setRowOverrides(
        Object.fromEntries(
          Object.entries(rowOverrides).filter(([id, patch]) => {
            const fresh = data.find((r) => r.id === id)
            return !!fresh && Object.entries(patch).some(([k, v]) => fresh[k as keyof LeadRow] !== v)
          }),
        ),
      )
  }
  const archiveUnconfirmed = [...hiddenIds].some((id) => data.some((r) => r.id === id))
  // The charts too: a stage or source change can be on a record this page does not list (opened from a link). Read-only copies of this
  // table (archived matches) leave the refreshing to the main one.
  const figuresPending = useFiguresPending() && (canEdit || canArchive)
  useRefreshUntilConfirmed(router, archiveUnconfirmed || figuresPending || Object.keys(rowOverrides).length > 0, 45_000)

  // `?lead=<id>` (e.g. a link from the AI assistant) opens that lead's sheet.
  if (focusLeadId !== seenFocus) {
    setSeenFocus(focusLeadId)
    if (focusLeadId) setOpen(data.find((r) => r.id === focusLeadId) ?? { id: focusLeadId })
  }

  const openId = open?.id
  const detailQuery = useQuery({
    queryKey: leadDetailKey(openId ?? ""),
    queryFn: async (): Promise<Detail | null> => {
      const r = await getLeadDetail(openId!)
      if (r.ok) return r.data
      // "Not found" is a real answer; anything else is a failure the user can retry (it used to look like a missing record).
      if (/could not be found/i.test(r.error)) return null
      throw new Error(r.error)
    },
    enabled: !!openId,
    staleTime: LEAD_DETAIL_FRESH_MS,
    refetchOnWindowFocus: false,
  })
  const current = openId && detailQuery.isSuccess ? detailQuery : null
  // The copy being edited. While there is unsaved typing it is not replaced by a newer one read in the background: that remounted the
  // form in the middle of a word, so the start was undone and the rest landed after the old text ("QA 1A 1 (Edited)"). Saving from an
  // older copy is still refused by its version token.
  const [held, setHeld] = useState<Detail | null>(null)
  const detail = heldDetail(held, current?.data ?? null, openId)
  // The read-only summary (header stage, dates, history) always shows the latest copy: holding it
  // with the edit form left a just-shared CV's stage/date/history stale until a manual reload.
  const summary = (openId && current?.data?.lead.id === openId ? current.data : null) ?? detail
  const onDirtyChange = useCallback(
    (dirty: boolean) => {
      unsaved.current = dirty
      setHeld(dirty ? detail : null)
    },
    [detail],
  )
  const forgetLead = (id: string) => queryClient.removeQueries({ queryKey: leadDetailKey(id) })
  // New table data from the server (a save, an import, a refresh) may mean changed records: re-check cached details on next open.
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["lead-detail"], refetchType: "none" })
  }, [data, queryClient])
  const editable = canEdit && !!detail && !detail.lead.archived
  const prefetchDetail = (id: string) =>
    void queryClient.prefetchQuery({
      queryKey: leadDetailKey(id),
      queryFn: async () => {
        const r = await getLeadDetail(id)
        if (r.ok) return r.data
        if (/could not be found/i.test(r.error)) return null
        throw new Error(r.error)
      },
      staleTime: LEAD_DETAIL_FRESH_MS,
    })

  // Closing always drops ?lead= so a refresh or back-navigation cannot reopen the dialog, and a
  // save/archive refreshes the server data (KPIs, counts, pagination) in place. Dropping the param
  // with history.replaceState + router.refresh() keeps the scroll position and always reads fresh
  // data; the old router.replace() to the param-less URL could serve that URL's cached payload
  // (stale KPIs/rows) and reset the scroll.
  function closeSheet(refresh = false) {
    unsaved.current = false
    setHeld(null)
    setOpen(null)
    const url = new URL(window.location.href)
    if (url.searchParams.has("lead")) {
      url.searchParams.delete("lead")
      window.history.replaceState(null, "", `${url.pathname}${url.search}`)
      // Always refresh after dropping ?lead=: the server props then arrive without the focus id,
      // which resets seenFocus so a later ?lead= link for the same record opens it again. Until
      // that lands, seenFocus still equals the old id, so the sheet cannot reopen by itself.
      router.refresh()
    } else if (refresh) router.refresh()
  }

  /** Cancel, the X, Escape and a press outside: typed changes are not dropped without asking. */
  async function requestClose() {
    if (askingToLeave.current) return
    if (unsaved.current) {
      askingToLeave.current = true
      const leave = await confirmDiscard().finally(() => (askingToLeave.current = false))
      if (!leave) return
    }
    closeSheet()
  }

  const extra1 = type === "candidate" ? "Job role" : type === "employer" ? "Positions" : "Service"
  const extra2 = type === "candidate" ? null : type === "employer" ? "Payment model" : "Conversion"

  // Memoised so opening or closing the record dialog does not re-render every row of the table.
  const columns = useMemo<ColumnDef<LeadRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: ({ column }) => <SortHeader column={column} title={type === "candidate" ? "Candidate" : "Employer"} />,
        cell: ({ row }) => (
          <div className="min-w-40">
            <Button
              variant="link"
              className="h-auto rounded-sm p-0 text-left font-medium whitespace-normal text-foreground no-underline hover:underline"
              onClick={() => setOpen(row.original)}
              onMouseEnter={() => prefetchDetail(row.original.id)}
              onFocus={() => prefetchDetail(row.original.id)}
              onPointerDown={() => prefetchDetail(row.original.id)}
            >
              {row.original.name}
            </Button>
            {row.original.archived && (
              <Badge variant="outline" className="ms-2 align-middle text-muted-foreground">
                Archived
              </Badge>
            )}
            {row.original.externalId && <div className="font-mono text-xs text-muted-foreground">{row.original.externalId}</div>}
          </div>
        ),
        meta: { label: "Name" },
      },
      {
        accessorKey: "externalId",
        header: "CRM ID",
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.externalId ?? "—"}</span>,
        meta: { label: "CRM ID" },
      },
      {
        accessorKey: "enquiryDate",
        header: ({ column }) => <SortHeader column={column} title="Enquiry" />,
        cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.enquiryDate)}</span>,
        meta: { label: "Enquiry date" },
      },
      {
        accessorKey: "platform",
        header: "Ad platform",
        cell: ({ row }) => (
          <div className="flex flex-col items-start gap-0.5">
            <Badge variant={row.original.platform === "Google" ? "secondary" : "outline"}>{row.original.platform}</Badge>
            {row.original.source && row.original.source !== row.original.platform && (
              <span className="text-caption text-muted-foreground">{row.original.source}</span>
            )}
          </div>
        ),
        meta: { label: "Source" },
      },
      {
        accessorKey: "stage",
        header: ({ column }) => <SortHeader column={column} title="Current stage" />,
        cell: ({ row }) => <StageBadge label={row.original.stage} category={row.original.stageCategory} />,
        meta: { label: "Stage" },
      },
      { accessorKey: "extra1", header: extra1, cell: ({ row }) => row.original.extra1 ?? "—", meta: { label: extra1 } },
      ...(extra2
        ? [
            {
              accessorKey: "extra2",
              header: extra2,
              cell: ({ row }: { row: { original: LeadRow } }) => row.original.extra2 ?? "—",
              meta: { label: extra2 },
            } as ColumnDef<LeadRow, unknown>,
          ]
        : []),
      {
        accessorKey: "assignedTo",
        header: "Assigned to",
        cell: ({ row }) => row.original.assignedTo ?? "—",
        meta: { label: "Assigned to" },
      },
      { accessorKey: "location", header: "Location", cell: ({ row }) => row.original.location ?? "—", meta: { label: "Location" } },
      {
        accessorKey: "nextFollowUp",
        header: ({ column }) => <SortHeader column={column} title="Follow-up" />,
        cell: ({ row }) =>
          row.original.nextFollowUp ? (
            <span className="whitespace-nowrap">
              {formatDate(row.original.nextFollowUp)}
              {row.original.overdue &&
                (row.original.overdueDays ? (
                  <OverdueBadge className="ml-2" days={row.original.overdueDays} />
                ) : (
                  <span className="ml-1 font-medium text-destructive">(overdue)</span>
                ))}
            </span>
          ) : (
            "—"
          ),
        meta: { label: "Follow-up" },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefetchDetail only wraps queryClient
    [type, extra1, extra2, queryClient],
  )

  const table = useMemo(
    () => (
      <DataTable
        columns={columns}
        data={visibleData}
        searchPlaceholder={null}
        pageSize={pageSize}
        showCount={false}
        emptyMessage={searching ? "Searching all records…" : search ? "No records match this search." : "No records."}
        initialSorting={[{ id: "enquiryDate", desc: true }]}
        initialHidden={{ location: false, externalId: false }}
        facets={[
          { columnId: "platform", title: "Ad platform" },
          { columnId: "stage", title: "Stage" },
        ]}
        rowAccent={(r) => overdueStrip(r.overdueDays)}
        mobileHidden={["extra1", "extra2", "assignedTo", "location", "nextFollowUp", "platform"]}
      />
    ),
    [columns, visibleData, pageSize, searching, search],
  )

  return (
    <>
      <div ref={tableRef} tabIndex={-1} className="outline-none">
        {table}
      </div>
      <Dialog open={!!open} onOpenChange={(o) => !o && void requestClose()}>
        <DialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <DialogContent
          className={cn(
            "fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[calc(100dvh-1rem)] w-[min(1040px,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop sm:max-h-[min(880px,calc(100dvh-2rem))] sm:w-[min(1040px,calc(100vw-2rem))]",
            "transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none",
          )}
        >
          <div className="flex items-start gap-3 border-b border-border px-5 pt-4 pb-3 sm:px-6">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-section-title">
                <span className="[overflow-wrap:anywhere]">{summary?.lead.name ?? open?.name ?? (current ? "Record not found" : "Loading…")}</span>
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-body-sm text-muted-foreground">
                {(summary?.lead.externalId ?? open?.externalId) ? `CRM ID ${summary?.lead.externalId ?? open?.externalId} · ` : ""}
                Enquiry {formatDate(summary?.lead.enquiryDate ?? open?.enquiryDate)} · {summary?.lead.stage ?? open?.stage ?? "—"}
              </DialogDescription>
            </div>
            <DialogClose
              aria-label="Close"
              className={cn(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                FOCUS,
              )}
            >
              <XIcon aria-hidden className="size-4" />
            </DialogClose>
          </div>
          {/* Keyed by record: each lead opens scrolled to the top, not where the last one was left. */}
          <div key={openId ?? "none"} className="min-h-0 flex-1 overflow-y-auto px-5 py-5 text-sm sm:px-6">
            {detailQuery.isError ? (
              <div className="space-y-3">
                <p className="text-muted-foreground">This record could not be loaded. Check your connection and try again.</p>
                <Button size="sm" variant="outline" onClick={() => void detailQuery.refetch()}>
                  Try again
                </Button>
              </div>
            ) : current && !summary ? (
              <p className="text-muted-foreground">This record could not be found. It may have been removed by a later import.</p>
            ) : !summary ? (
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]" aria-busy="true" aria-label="Loading record">
                {/* No wrapper: an empty grid row left a blank gap at the top of the dialog. */}
                <LoadingTimeoutNotice className="lg:col-span-2" onRetry={() => void detailQuery.refetch({ cancelRefetch: true })} />
                <div className="space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="h-24 w-full" />
                </div>
                <div className="space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-2/3" />
                </div>
              </div>
            ) : (
              <div className={cn("grid gap-6", editable && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]")}>
                <div className="min-w-0 space-y-6 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-12rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
                  <dl className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] gap-x-3 gap-y-1.5 empty:hidden">
                    {(
                      [
                        ["Contact person", summary.lead.contactPerson],
                        ["Phone", summary.lead.phone],
                        ["Email", summary.lead.email],
                        ["Location", summary.lead.location],
                        ["Assigned to", summary.lead.assignedTo],
                        ["Job role", summary.lead.jobRole],
                        ["Positions", summary.lead.positionsRequired],
                        ["Payment model", summary.lead.paymentModel],
                        ["Fee discussion", summary.lead.feeDiscussion],
                        ["Recruitment status", summary.lead.recruitmentStatus],
                        ["Placement status", summary.lead.placementStatus],
                        ["Service type", summary.lead.hr?.serviceType],
                        ["Consultation status", summary.lead.hr?.consultationStatus],
                        ["Commercial details", summary.lead.hr?.commercialDetails],
                        ["Proposal / agreement", summary.lead.hr?.proposalAgreementStatus],
                        ["Follow-up status", summary.lead.hr?.followUpStatus],
                        ["Next follow-up", summary.lead.nextFollowUp ? formatDate(summary.lead.nextFollowUp) : null],
                        ["Conversion", summary.lead.hr?.conversionStatus],
                        ...LEAD_DATE_FIELDS[summary.lead.leadType as LeadType].map((f): [string, unknown] => [
                          `${f.label} date`,
                          summary.lead.dates[f.key] ? formatDate(summary.lead.dates[f.key]) : null,
                        ]),
                        ["Non-conversion reason", summary.lead.nonConversionReason],
                        [summary.lead.leadType === "hr_service" ? "Remarks" : "Other / notes", summary.lead.notes],
                      ] as [string, unknown][]
                    )
                      .filter(([, v]) => v !== null && v !== undefined && v !== "")
                      .map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-muted-foreground">{k}</dt>
                          <dd className="break-words">{String(v)}</dd>
                        </div>
                      ))}
                  </dl>
                  {summary.lead.archived && (
                    <p role="status" className="rounded-md border border-destructive/40 p-3 text-destructive">
                      Archived on {formatDate(summary.lead.archivedAt)}
                      {summary.lead.archiveReason ? ` — ${summary.lead.archiveReason}` : ""}. Restore it from Administration → Archived
                      records.
                    </p>
                  )}
                  <div className="space-y-2">
                    <h3 className="text-label font-semibold">Stage history</h3>
                    <p className="text-xs text-muted-foreground">
                      {originText(summary.lead.origin)} on {formatDate(summary.lead.origin.at)}
                    </p>
                    {summary.events.length ? (
                      <ol className="space-y-2 border-l pl-4">
                        {summary.events.map((e, i) => (
                          <li key={i} className="space-y-0.5">
                            <div className="font-medium">{e.stage}</div>
                            <div className="text-xs text-muted-foreground">
                              {stageEventText(e, { entry: i === 0 && !summary.lead.origin.imported }).when}
                            </div>
                            <Badge variant={e.source === "confirmed" ? "secondary" : "outline"}>
                              {stageEventText(e, { entry: i === 0 && !summary.lead.origin.imported }).badge}
                            </Badge>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-muted-foreground">No stage history recorded.</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-label font-semibold">Seen in imports</h3>
                    <p className="text-xs text-muted-foreground">
                      {summary.snapshots.map((s) => `${formatDate(s.asOf)}: ${s.stage}`).join(" · ") || "—"}
                    </p>
                  </div>
                  {summary.lead.leadType === "candidate" && <CandidateJobs candidateId={summary.lead.id} name={summary.lead.name} canEdit={editable} />}
                  {summary.lead.leadType === "employer" && <EmployerJobs employer={summary.lead} canEdit={editable} canDelete={editable && canArchive} onChanged={() => router.refresh()} />}
                  {Object.keys(summary.lead.extra ?? {}).length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-label font-semibold">Extra columns from the file</h3>
                      <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1 text-xs">
                        {Object.entries(summary.lead.extra).map(([k, v]) => (
                          <div key={k} className="contents">
                            <dt className="text-muted-foreground">{k}</dt>
                            <dd className="break-words">{String(v)}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </div>
                {editable && (
                  <section aria-labelledby="lead-edit-heading" className="min-w-0 space-y-3 lg:border-l lg:border-border lg:pl-6">
                    <h3 id="lead-edit-heading" className="text-label font-semibold">
                      Edit this record
                    </h3>
                    {/* Keyed by version: the fields and the hidden version token always come from the same copy of the record. A cached
                        copy re-checked in the background remounts the form with the newer values instead of pairing old values with the
                        new token (which would let a save overwrite someone else's change). A refused save marks the cached copy stale. */}
                    <ValidatedForm
                      key={`${detail.lead.id}:${detail.lead.version}`}
                      action={async (form) => {
                        const result = await updateRecruitmentLead(form)
                        if (!result.ok) {
                          void queryClient.invalidateQueries({ queryKey: leadDetailKey(detail.lead.id), refetchType: "none" })
                          return { error: result.error, fields: result.fields }
                        }
                        forgetLead(detail.lead.id)
                        const typed = (name: string) => String(form.get(name) ?? "").trim()
                        const stage = detail.stages.find((x) => String(x.id) === form.get("stageId"))
                        const source = detail.sources.find((x) => String(x.id) === form.get("sourceId"))
                        const followUp = stage?.category === "won" || stage?.category === "lost" ? null : typed("followUpDate") || null
                        // The figures above the list move in the same moment as the row.
                        const fact = editedInFigures(detail.lead.id, {
                          enquiryDate: typed("enquiryDate") || detail.lead.enquiryDate,
                          platform: source?.platform ?? null,
                          category: stage?.category ?? null,
                          stageChangedOn: stage && stage.id !== detail.lead.stageId ? typed("stageDate") || today() : null,
                          followUp,
                          // Only what really changed, so an edit of a name does not hide the charts.
                          charted: {
                            ...(stage && stage.id !== detail.lead.stageId ? { stage: stage.label } : {}),
                            ...(source && source.id !== detail.lead.sourceId ? { source: source.name } : {}),
                            ...(type === "employer" && typed("positionsRequired") !== String(detail.lead.positionsRequired ?? "")
                              ? { extra1: Number(typed("positionsRequired")) || null }
                              : {}),
                            ...(type === "hr_service" && typed("serviceType") !== (detail.lead.hr?.serviceType ?? "")
                              ? { extra1: typed("serviceType") || null }
                              : {}),
                            ...(type === "hr_service" && typed("conversionStatus") !== (detail.lead.hr?.conversionStatus ?? "")
                              ? { extra2: typed("conversionStatus") || null }
                              : {}),
                          },
                        })
                        // Every column of the list, not only name and stage: the others kept their old value until the page was read again.
                        const row: Partial<LeadRow> = {
                          name: typed("name") || detail.lead.name,
                          enquiryDate: typed("enquiryDate") || detail.lead.enquiryDate,
                          ...(stage ? { stage: stage.label, stageCategory: stage.category } : {}),
                          ...(source ? { source: source.name, platform: PLATFORM_LABEL[source.platform as Platform] ?? source.platform } : {}),
                          assignedTo: typed("assignedTo") || null,
                          location: typed("location") || null,
                          nextFollowUp: followUp,
                          ...(fact
                            ? { overdue: fact.overdue, overdueDays: fact.overdue && followUp ? daysBetween(followUp, today()) : null }
                            : {}),
                          extra1:
                            type === "candidate"
                              ? typed("jobRole") || null
                              : type === "employer"
                                ? typed("positionsRequired")
                                  ? Number(typed("positionsRequired"))
                                  : null
                                : typed("serviceType") || null,
                          ...(type === "hr_service" ? { extra2: typed("conversionStatus") || null } : {}),
                        }
                        setRowOverrides((o) => ({ ...o, [detail.lead.id]: row }))
                        setTimeout(
                          () =>
                            setRowOverrides((o) =>
                              o[detail.lead.id] === row ? Object.fromEntries(Object.entries(o).filter(([id]) => id !== detail.lead.id)) : o,
                            ),
                          45_000,
                        )
                        recordsChanged()
                        toast.success("Record updated.", { id: "lead-record", description: "Your changes are saved." })
                        closeSheet(true)
                        // Opened again, the record must not show the copy from before the save (its stage history lacked the new row).
                        forgetLead(detail.lead.id)
                        prefetchDetail(detail.lead.id)
                      }}
                      errorTitle="Record not saved"
                      onDirtyChange={onDirtyChange}
                      className="grid gap-x-4 gap-y-3 sm:grid-cols-2"
                    >
                      <input type="hidden" name="id" value={detail.lead.id} />
                      <input type="hidden" name="leadType" value={detail.lead.leadType} />
                      <input type="hidden" name="version" value={detail.lead.version} />
                      {type === "candidate" && cvAutofill && <CvAutofill availability={cvAutofill} className="sm:col-span-2" />}
                      <FormSection
                        icon={UserIcon}
                        title="Record"
                        description="Core details and current pipeline position."
                        className="sm:col-span-2"
                      >
                        <TextField
                          name="name"
                          label="Name"
                          required
                          maxLength={180}
                          defaultValue={detail.lead.name}
                          autoFocus
                          className="sm:col-span-2"
                        />
                        <DateField name="enquiryDate" label="Enquiry date" required defaultValue={detail.lead.enquiryDate} />
                        <SelectField
                          name="sourceId"
                          label="Lead source"
                          required
                          options={detail.sources.map((x) => ({ value: String(x.id), label: x.name }))}
                          defaultValue={String(detail.lead.sourceId ?? "")}
                          placeholder="Choose source"
                        />
                        <SelectField
                          name="stageId"
                          label="Current stage"
                          options={detail.stages.map((x) => ({ value: String(x.id), label: x.label }))}
                          defaultValue={String(detail.lead.stageId ?? "")}
                          placeholder="Choose stage"
                        />
                      </FormSection>
                      <FormSection
                        icon={ContactIcon}
                        title="Contact"
                        description="Contact details for this record."
                        className="sm:col-span-2"
                      >
                        <TextField
                          name="contactPerson"
                          label="Contact person"
                          defaultValue={detail.lead.contactPerson ?? ""}
                          maxLength={180}
                        />
                        <TextField
                          name="phone"
                          label="Phone"
                          type="tel"
                          inputMode="tel"
                          allow={PHONE_TYPING}
                          // An unchanged stored number (older import) never blocks saving other changes; a new one is checked.
                          validate={(v) => (v.trim() === (detail.lead.phone ?? "").trim() ? null : phoneProblem(v))}
                          icon={PhoneIcon}
                          defaultValue={detail.lead.phone ?? ""}
                          maxLength={80}
                        />
                        <TextField
                          name="email"
                          label="Email"
                          type="email"
                          inputMode="email"
                          validate={validators.email}
                          icon={MailIcon}
                          defaultValue={detail.lead.email ?? ""}
                          maxLength={254}
                        />
                        <TextField name="location" label="Location" defaultValue={detail.lead.location ?? ""} maxLength={180} />
                        {type === "candidate" && (
                          <TextField name="jobRole" label="Job role" defaultValue={detail.lead.jobRole ?? ""} maxLength={180} />
                        )}
                        {type === "employer" && (
                          <>
                            <TextField
                              name="positionsRequired"
                              label="Positions required"
                              inputMode="numeric"
                              validate={(v) =>
                                !/^\d+$/.test(v.trim())
                                  ? "Enter a whole number, for example 5."
                                  : Number(v) > 10000
                                    ? "That is more than 10,000 positions. Check for an extra digit."
                                    : null
                              }
                              defaultValue={String(detail.lead.positionsRequired ?? "")}
                              maxLength={9}
                            />
                            <TextField
                              name="paymentModel"
                              label="Payment model"
                              defaultValue={detail.lead.paymentModel ?? ""}
                              maxLength={100}
                            />
                            <TextField
                              name="feeDiscussion"
                              label="Fee discussion"
                              defaultValue={detail.lead.feeDiscussion ?? ""}
                              maxLength={1000}
                            />
                            <TextField
                              name="recruitmentStatus"
                              label="Recruitment status"
                              defaultValue={detail.lead.recruitmentStatus ?? ""}
                              maxLength={200}
                            />
                            <TextField
                              name="placementStatus"
                              label="Placement status"
                              defaultValue={detail.lead.placementStatus ?? ""}
                              maxLength={200}
                            />
                          </>
                        )}
                        {type === "hr_service" && (
                          <>
                            <TextField
                              name="serviceType"
                              label="Service type"
                              defaultValue={detail.lead.hr?.serviceType ?? ""}
                              maxLength={180}
                            />
                            {(
                              [
                                ["consultationStatus", "Consultation status", HR_CONSULTATION_STATUSES, detail.lead.hr?.consultationStatus],
                                [
                                  "proposalAgreementStatus",
                                  "Proposal / agreement status",
                                  HR_PROPOSAL_AGREEMENT_STATUSES,
                                  detail.lead.hr?.proposalAgreementStatus,
                                ],
                                ["followUpStatus", "Follow-up status", HR_FOLLOW_UP_STATUSES, detail.lead.hr?.followUpStatus],
                                ["conversionStatus", "Conversion status", HR_CONVERSION_STATUSES, detail.lead.hr?.conversionStatus],
                              ] as const
                            ).map(([name, label, values, current]) => (
                              <SelectField
                                key={name}
                                name={name}
                                label={label}
                                options={values.map((value) => ({ value, label: value }))}
                                defaultValue={current ?? ""}
                                placeholder="Not recorded"
                              />
                            ))}
                            <TextareaField
                              name="commercialDetails"
                              label="Commercial details"
                              maxLength={2000}
                              rows={2}
                              defaultValue={detail.lead.hr?.commercialDetails ?? ""}
                              className="sm:col-span-2"
                            />
                          </>
                        )}
                        <TextField name="assignedTo" label="Assigned to" defaultValue={detail.lead.assignedTo ?? ""} maxLength={180} />
                        <DateField name="followUpDate" label="Next follow-up date" defaultValue={detail.lead.nextFollowUp ?? ""} />
                      </FormSection>
                      <FormSection
                        icon={BriefcaseIcon}
                        title="Stage and notes"
                        description="Record stage changes, milestones, and notes."
                        className="sm:col-span-2"
                      >
                        <DateField name="stageDate" label="Date of a stage change" />
                        {LEAD_DATE_FIELDS[type].map((f) => (
                          <DateField
                            key={f.key}
                            name={`date_${f.key}`}
                            label={`${f.label} date`}
                            defaultValue={detail.lead.dates[f.key] ?? ""}
                          />
                        ))}
                        <TextField
                          name="nonConversionReason"
                          label="Non-conversion reason"
                          defaultValue={detail.lead.nonConversionReason ?? ""}
                          maxLength={500}
                        />
                        <TextareaField
                          name="notes"
                          label={type === "hr_service" ? "Remarks" : "Other / notes"}
                          defaultValue={detail.lead.notes ?? ""}
                          maxLength={4000}
                          rows={4}
                          className="sm:col-span-2"
                        />
                      </FormSection>
                      <SubmitButton className="sm:col-span-2">Save changes</SubmitButton>
                    </ValidatedForm>
                  </section>
                )}
              </div>
            )}
          </div>
          {detail && (editable || (canArchive && !detail.lead.archived)) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3 sm:px-6">
              {canArchive && !detail.lead.archived && (
                <Button
                  variant="outline"
                  className="text-destructive"
                  disabled={archiving}
                  onClick={async () => {
                    const reason = await confirmWithReason({
                      title: `Archive ${detail.lead.name}?`,
                      description:
                        "The record leaves all lists, reports and exports. Its stage history and audit trail are kept, and an administrator can restore it later.",
                      reason: { label: "Reason (required)", minLength: 3, maxLength: 500 },
                      confirmLabel: "Archive record",
                      destructive: true,
                    })
                    if (!reason) return
                    setArchiving(true)
                    const r = await answerOf(() => archiveLead({ id: detail.lead.id, reason }))
                    setArchiving(false)
                    if (r.ok) {
                      forgetLead(detail.lead.id)
                      setHiddenIds((h) => new Set(h).add(detail.lead.id))
                      removeFromFigures(detail.lead.id)
                      recordsChanged()
                      toast.success("Record archived.", {
                        id: "lead-record",
                        description: "An admin can restore it from Archived records.",
                        // Long enough for a screen reader to finish announcing it.
                        duration: 8000,
                      })
                      closeSheet(true)
                      // The archived row (and the button focus would return to) is gone: land
                      // focus on the list instead of jumping to the top of the page.
                      requestAnimationFrame(() => tableRef.current?.focus({ preventScroll: true }))
                    } else toast.error(r.error, { id: "lead-record" })
                  }}
                >
                  Archive this record
                </Button>
              )}
              <div className="ms-auto flex gap-2">
                <DialogClose render={<Button variant="outline" />}>{editable ? "Cancel" : "Close"}</DialogClose>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
