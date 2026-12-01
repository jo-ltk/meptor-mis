"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import type { ColumnDef } from "@tanstack/react-table"
import { DataTable, SortHeader } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import { OverdueBadge, overdueStrip } from "@/components/sdk/overdue-badge"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog"
import { XIcon } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/dates"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { EVENT_SOURCE_LABEL, type EventSource, type LeadType } from "@/lib/domain"
import { confirmWithReason } from "@/components/confirm-dialog"
import { EmployerStatusInputs, HrStatusInputs, LeadDateInputs } from "@/components/lead-form-fields"
import { LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { archiveLead, getLeadDetail, updateRecruitmentLead } from "./leads-actions"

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
}

type Detail = Extract<Awaited<ReturnType<typeof getLeadDetail>>, { ok: true }>["data"]

/** The lead shown in the side sheet. Opened from the table (full row) or from a `?lead=<id>` link (id only). */
type Opened = { id: string; name?: string; externalId?: string | null; enquiryDate?: string; stage?: string }

export function LeadsTable({ data, type, focusLeadId, canEdit = false, canArchive = false, initialSearch }: { data: LeadRow[]; type: LeadType; focusLeadId?: string; canEdit?: boolean; canArchive?: boolean; initialSearch?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState<Opened | null>(null)
  const [loaded, setLoaded] = useState<{ id: string; detail: Detail | null } | null>(null)
  const [seenFocus, setSeenFocus] = useState<string | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [archiving, setArchiving] = useState(false)

  // `?lead=<id>` (e.g. a link from the AI assistant) opens that lead's sheet.
  if (focusLeadId !== seenFocus) {
    setSeenFocus(focusLeadId)
    if (focusLeadId) setOpen(data.find((r) => r.id === focusLeadId) ?? { id: focusLeadId })
  }

  const openId = open?.id
  useEffect(() => {
    if (!openId) return
    let live = true
    getLeadDetail(openId).then((r) => {
      if (live) setLoaded({ id: openId, detail: r.ok ? r.data : null })
    })
    return () => {
      live = false
    }
  }, [openId])
  const current = loaded && loaded.id === openId ? loaded : null
  const detail = current?.detail ?? null
  const editable = canEdit && !!detail && !detail.lead.archived

  function closeSheet() {
    setOpen(null)
    const url = new URL(window.location.href)
    if (url.searchParams.has("lead")) {
      url.searchParams.delete("lead")
      router.replace(`${url.pathname}${url.search}`, { scroll: false })
    }
  }

  const extra1 = type === "candidate" ? "Job role" : type === "employer" ? "Positions" : "Service"
  const extra2 = type === "candidate" ? null : type === "employer" ? "Payment model" : "Conversion"

  const columns: ColumnDef<LeadRow, unknown>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => <SortHeader column={column} title={type === "candidate" ? "Candidate" : "Employer"} />,
      cell: ({ row }) => (
        <div className="min-w-40">
          <Button
            variant="link"
            className="h-auto rounded-sm p-0 text-left font-medium whitespace-normal text-foreground no-underline hover:underline"
            onClick={() => setOpen(row.original)}
          >
            {row.original.name}
          </Button>
          {row.original.externalId && <div className="font-mono text-xs text-muted-foreground">{row.original.externalId}</div>}
        </div>
      ),
      meta: { label: "Name" },
    },
    { accessorKey: "externalId", header: "CRM ID", cell: ({ row }) => <span className="font-mono text-xs">{row.original.externalId ?? "—"}</span>, meta: { label: "CRM ID" } },
    { accessorKey: "enquiryDate", header: ({ column }) => <SortHeader column={column} title="Enquiry" />, cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.enquiryDate)}</span>, meta: { label: "Enquiry date" } },
    {
      accessorKey: "platform",
      header: "Ad platform",
      cell: ({ row }) => (
        <div className="flex flex-col items-start gap-0.5">
          <Badge variant={row.original.platform === "Google" ? "secondary" : "outline"}>{row.original.platform}</Badge>
          {row.original.source && row.original.source !== row.original.platform && <span className="text-caption text-muted-foreground">{row.original.source}</span>}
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
    ...(extra2 ? [{ accessorKey: "extra2", header: extra2, cell: ({ row }: { row: { original: LeadRow } }) => row.original.extra2 ?? "—", meta: { label: extra2 } } as ColumnDef<LeadRow, unknown>] : []),
    { accessorKey: "assignedTo", header: "Assigned to", cell: ({ row }) => row.original.assignedTo ?? "—", meta: { label: "Assigned to" } },
    { accessorKey: "location", header: "Location", cell: ({ row }) => row.original.location ?? "—", meta: { label: "Location" } },
    {
      accessorKey: "nextFollowUp",
      header: ({ column }) => <SortHeader column={column} title="Follow-up" />,
      cell: ({ row }) =>
        row.original.nextFollowUp ? (
          <span className="whitespace-nowrap">
            {formatDate(row.original.nextFollowUp)}
            {row.original.overdue && (row.original.overdueDays ? <OverdueBadge className="ml-2" days={row.original.overdueDays} /> : <span className="ml-1 font-medium text-destructive">(overdue)</span>)}
          </span>
        ) : (
          "—"
        ),
      meta: { label: "Follow-up" },
    },
  ]

  return (
    <>
      <DataTable
        columns={columns}
        data={data}
        searchPlaceholder="Search name, ID, stage, source…"
        initialSearch={initialSearch}
        initialSorting={[{ id: "enquiryDate", desc: true }]}
        initialHidden={{ location: false, externalId: false }}
        facets={[
          { columnId: "platform", title: "Ad platform" },
          { columnId: "stage", title: "Stage" },
        ]}
        rowAccent={(r) => overdueStrip(r.overdueDays)}
        mobileHidden={["extra1", "extra2", "assignedTo", "location", "nextFollowUp", "platform"]}
      />
      <Dialog open={!!open} onOpenChange={(o) => !o && closeSheet()}>
        <DialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <DialogContent
          className={cn(
            "fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[calc(100dvh-1rem)] w-[min(1040px,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop sm:max-h-[min(880px,calc(100dvh-2rem))] sm:w-[min(1040px,calc(100vw-2rem))]",
            "transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none"
          )}
        >
          <div className="flex items-start gap-3 border-b border-border px-5 pt-4 pb-3 sm:px-6">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-section-title">{open?.name ?? detail?.lead.name ?? (current ? "Record not found" : "Loading…")}</DialogTitle>
              <DialogDescription className="mt-0.5 text-body-sm text-muted-foreground">
                {(open?.externalId ?? detail?.lead.externalId) ? `CRM ID ${open?.externalId ?? detail?.lead.externalId} · ` : ""}
                Enquiry {formatDate(open?.enquiryDate ?? detail?.lead.enquiryDate)} · {open?.stage ?? detail?.lead.stage ?? "—"}
              </DialogDescription>
            </div>
            <DialogClose aria-label="Close" className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground", FOCUS)}>
              <XIcon aria-hidden className="size-4" />
            </DialogClose>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 text-sm sm:px-6">
            {current && !detail ? (
              <p className="text-muted-foreground">This record could not be found. It may have been removed by a later import.</p>
            ) : !detail ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (
              <div className={cn("grid gap-6", editable && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]")}>
                <div className="min-w-0 space-y-6">
                  <dl className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                    {(
                      [
                        ["Contact person", detail.lead.contactPerson],
                        ["Phone", detail.lead.phone],
                        ["Email", detail.lead.email],
                        ["Location", detail.lead.location],
                        ["Assigned to", detail.lead.assignedTo],
                        ["Job role", detail.lead.jobRole],
                        ["Positions", detail.lead.positionsRequired],
                        ["Payment model", detail.lead.paymentModel],
                        ["Fee discussion", detail.lead.feeDiscussion],
                        ["Recruitment status", detail.lead.recruitmentStatus],
                        ["Placement status", detail.lead.placementStatus],
                        ["Service type", detail.lead.hr?.serviceType],
                        ["Consultation status", detail.lead.hr?.consultationStatus],
                        ["Commercial details", detail.lead.hr?.commercialDetails],
                        ["Proposal / agreement", detail.lead.hr?.proposalAgreementStatus],
                        ["Follow-up status", detail.lead.hr?.followUpStatus],
                        ["Follow-up date", detail.lead.hr?.followUpDate ? formatDate(detail.lead.hr.followUpDate) : null],
                        ["Conversion", detail.lead.hr?.conversionStatus],
                        ...LEAD_DATE_FIELDS[detail.lead.leadType as LeadType].map((f): [string, unknown] => [`${f.label} date`, detail.lead.dates[f.key] ? formatDate(detail.lead.dates[f.key]) : null]),
                        ["Non-conversion reason", detail.lead.nonConversionReason],
                        [detail.lead.leadType === "hr_service" ? "Remarks" : "Other / notes", detail.lead.notes],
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
                  {detail.lead.archived && (
                    <p role="status" className="rounded-md border border-destructive/40 p-3 text-destructive">
                      Archived on {formatDate(detail.lead.archivedAt?.slice(0, 10))}{detail.lead.archiveReason ? ` — ${detail.lead.archiveReason}` : ""}. Restore it from Administration → Archived records.
                    </p>
                  )}
                  <div className="space-y-2">
                    <h3 className="text-label font-semibold">Stage history</h3>
                    {detail.events.length ? (
                      <ol className="space-y-2 border-l pl-4">
                        {detail.events.map((e, i) => (
                          <li key={i} className="space-y-0.5">
                            <div className="font-medium">{e.stage}</div>
                            <div className="text-xs text-muted-foreground">
                              {e.source === "observed" && e.from ? `Between ${formatDate(e.from)} and ${formatDate(e.date)}` : e.source === "baseline" ? `Already at this stage on ${formatDate(e.date)} (first import)` : formatDate(e.date)}
                            </div>
                            <Badge variant={e.source === "confirmed" ? "secondary" : "outline"}>
                              {EVENT_SOURCE_LABEL[e.source as EventSource]}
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
                    <p className="text-xs text-muted-foreground">{detail.snapshots.map((s) => `${formatDate(s.asOf)}: ${s.stage}`).join(" · ") || "—"}</p>
                  </div>
                  {Object.keys(detail.lead.extra ?? {}).length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-label font-semibold">Extra columns from the file</h3>
                      <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1 text-xs">
                        {Object.entries(detail.lead.extra).map(([k, v]) => (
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
                    <h3 id="lead-edit-heading" className="text-label font-semibold">Edit this record</h3>
                    <form id="lead-edit-form" onSubmit={async(e)=>{e.preventDefault();if(saving)return;setSaving(true);try{const result=await updateRecruitmentLead(new FormData(e.currentTarget));if(result.ok){toast.success("Record updated.");setOpen(null);router.refresh()}else toast.error(result.error)}finally{setSaving(false)}}} className="grid gap-3 sm:grid-cols-2">
                      <input type="hidden" name="id" value={detail.lead.id}/><input type="hidden" name="leadType" value={detail.lead.leadType}/><input type="hidden" name="version" value={detail.lead.version}/>
                      <label className="grid gap-1">Name<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="name" required maxLength={180} defaultValue={detail.lead.name}/></label>
                      <label className="grid gap-1">Enquiry date<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" type="date" name="enquiryDate" required defaultValue={detail.lead.enquiryDate}/></label>
                      <label className="grid gap-1">Lead source<select className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="sourceId" defaultValue={detail.lead.sourceId ?? ""} required><option value="">Choose source</option>{detail.sources.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                      <label className="grid gap-1">Current stage<select className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="stageId" defaultValue={detail.lead.stageId}>{detail.stages.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
                      <label className="grid gap-1">Contact person<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="contactPerson" defaultValue={detail.lead.contactPerson ?? ""} maxLength={180}/></label>
                      <label className="grid gap-1">Phone<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="phone" defaultValue={detail.lead.phone ?? ""} maxLength={80}/></label>
                      <label className="grid gap-1">Email<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" type="email" name="email" defaultValue={detail.lead.email ?? ""} maxLength={254}/></label>
                      <label className="grid gap-1">Location<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="location" defaultValue={detail.lead.location ?? ""} maxLength={180}/></label>
                      {type === "candidate" && <label className="grid gap-1">Job role<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="jobRole" defaultValue={detail.lead.jobRole ?? ""} maxLength={180}/></label>}
                      {type === "employer" && <><label className="grid gap-1">Positions required<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="positionsRequired" defaultValue={detail.lead.positionsRequired ?? ""} maxLength={100}/></label><label className="grid gap-1">Payment model<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="paymentModel" defaultValue={detail.lead.paymentModel ?? ""} maxLength={100}/></label><label className="grid gap-1">Fee discussion<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="feeDiscussion" defaultValue={detail.lead.feeDiscussion ?? ""} maxLength={1000}/></label><EmployerStatusInputs recruitmentStatus={detail.lead.recruitmentStatus} placementStatus={detail.lead.placementStatus}/></>}
                      {type === "hr_service" && <><label className="grid gap-1">Service type<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="serviceType" defaultValue={detail.lead.hr?.serviceType ?? ""} maxLength={180}/></label><label className="grid gap-1">Follow-up date<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" type="date" name="followUpDate" defaultValue={detail.lead.hr?.followUpDate ?? ""}/></label><HrStatusInputs values={detail.lead.hr}/></>}
                      <label className="grid gap-1">Assigned to<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="assignedTo" defaultValue={detail.lead.assignedTo ?? ""} maxLength={180}/></label>
                      <label className="grid gap-1">Date of a stage change <span className="text-xs text-muted-foreground">(only if you change the stage; empty = today)</span><input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" type="date" name="stageDate"/></label>
                      <LeadDateInputs type={type} values={detail.lead.dates}/>
                      <label className="grid gap-1">Non-conversion reason<input className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-3" name="nonConversionReason" defaultValue={detail.lead.nonConversionReason ?? ""} maxLength={500}/></label>
                      <label className="grid gap-1 sm:col-span-2">{type === "hr_service" ? "Remarks" : "Other / notes"}<textarea className="min-h-20 w-full min-w-0 rounded-md border border-input bg-card px-3 py-2" name="notes" defaultValue={detail.lead.notes ?? ""} maxLength={4000}/></label>
                    </form>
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
                      description: "The record leaves all lists, reports and exports. Its stage history and audit trail are kept, and an administrator can restore it later.",
                      reason: { label: "Reason (required)", minLength: 3, maxLength: 500 },
                      confirmLabel: "Archive record",
                      destructive: true,
                    })
                    if (!reason) return
                    setArchiving(true)
                    const r = await archiveLead({ id: detail.lead.id, reason })
                    setArchiving(false)
                    if (r.ok) {
                      toast.success("Record archived.")
                      closeSheet()
                      router.refresh()
                    } else toast.error(r.error)
                  }}
                >
                  Archive this record
                </Button>
              )}
              <div className="ms-auto flex gap-2">
                <DialogClose render={<Button variant="outline" />}>{editable ? "Cancel" : "Close"}</DialogClose>
                {editable && (
                  <Button type="submit" form="lead-edit-form" disabled={saving} aria-busy={saving}>{saving ? "Saving…" : "Save changes"}</Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
