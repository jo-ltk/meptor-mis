"use client"

import { useCallback, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@ui-sdk/react/button"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import {
  ArchiveIcon,
  CalendarClockIcon,
  MailIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  RouteIcon,
  Share2Icon,
} from "lucide-react"
import { toast } from "sonner"
import { CvAutofill, type CvAutofillAvailability } from "@/components/candidates/cv-autofill"
import { confirmWithReason } from "@/components/confirm-dialog"
import { confirmDiscard, SubmitButton, ValidatedForm } from "@/components/form/form-kit"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { RecordDialog } from "@/components/records/record-dialog"
import { Facts, RecordAvatar } from "@/components/records/record-parts"
import { StageBadge } from "@/components/sdk/stage-badge"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/dates"
import { LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { useRecordsChanged } from "@/lib/query/records-changed"
import type { CandidateRow, CandidateStage } from "@/lib/recruitment/candidate-view"
import { originText, stageEventText } from "@/lib/stage-history"
import { answerOf } from "@/lib/use-action"
import { cn } from "@/lib/utils"
import { archiveLead, updateRecruitmentLead } from "../leads-actions"
import { CandidateJobs } from "@/components/recruitment/candidate-jobs"
import { candidateDetailQuery, rowOfDetail, type CandidateDetail } from "./candidate-detail"
import { CandidateFields, type CandidateSuggestions } from "./candidate-fields"
import { FollowUpText } from "./follow-up-text"

const TAB =
  "h-8 flex-1 cursor-pointer rounded-full px-3 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-card aria-selected:text-foreground aria-selected:shadow-card"

export type ProfileTab = "overview" | "cvs" | "history"

export function CandidateProfile({
  id,
  name,
  open,
  initialTab = "overview",
  startEditing = false,
  today,
  stages,
  suggestions,
  cvAutofill,
  canEdit,
  canArchive,
  onClose,
  onStage,
  onFollowUp,
  onSaved,
  onArchived,
}: {
  id: string
  /** Known from the list, shown while the rest loads. */
  name?: string
  /** False while a quick action opened from here is on screen; the profile comes back after it. */
  open: boolean
  initialTab?: ProfileTab
  startEditing?: boolean
  today: string
  stages: CandidateStage[]
  suggestions: CandidateSuggestions
  cvAutofill: CvAutofillAvailability
  canEdit: boolean
  canArchive: boolean
  onClose: () => void
  onStage: (row: CandidateRow) => void
  onFollowUp: (row: CandidateRow) => void
  onSaved: (row: CandidateRow) => void
  onArchived: (id: string) => void
}) {
  const queryClient = useQueryClient()
  const recordsChanged = useRecordsChanged()
  const [tab, setTab] = useState<ProfileTab>(initialTab)
  const [wantsEdit, setWantsEdit] = useState(startEditing)
  // The copy being edited: a newer one read in the background must not replace what is being typed. The server refuses a save
  // made from an older copy.
  const [editing, setEditing] = useState<CandidateDetail | null>(null)
  const [archiving, setArchiving] = useState(false)
  const unsaved = useRef(false)
  const asking = useRef(false)
  // Stable: a new function on each render reported the old "unsaved" again after the save, and closing then asked about it.
  const onDirtyChange = useCallback((dirty: boolean) => {
    unsaved.current = dirty
  }, [])

  const query = useQuery(candidateDetailQuery(id))
  const detail = query.data ?? null
  const lead = detail?.lead
  const editable = canEdit && !!lead && !lead.archived
  if (wantsEdit && detail && !query.isFetching) {
    setWantsEdit(false)
    if (editable) setEditing(detail)
  }
  const row = detail ? rowOfDetail(detail, stages) : null

  async function mayLeave() {
    if (asking.current) return false
    if (!unsaved.current) return true
    asking.current = true
    const leave = await confirmDiscard().finally(() => (asking.current = false))
    if (leave) unsaved.current = false
    return leave
  }

  async function archive() {
    if (!lead) return
    const reason = await confirmWithReason({
      title: `Archive ${lead.name}?`,
      description:
        "The candidate leaves all lists, reports and exports. The history is kept, and an administrator can restore the record later.",
      reason: { label: "Reason (required)", minLength: 3, maxLength: 500 },
      confirmLabel: "Archive candidate",
      destructive: true,
    })
    if (!reason) return
    setArchiving(true)
    const r = await answerOf(() => archiveLead({ id, reason }))
    setArchiving(false)
    if (!r.ok) return void toast.error(r.error, { id: "candidate-saved" })
    recordsChanged()
    toast.success("Candidate archived.", {
      id: "candidate-saved",
      description: "An administrator can restore it from Archived records.",
      duration: 8000,
    })
    onArchived(id)
  }

  const title = editing ? `Edit ${editing.lead.name}` : (lead?.name ?? (query.isSuccess ? "Candidate not found" : (name ?? "Loading…")))

  return (
    <RecordDialog
      open={open}
      onRequestClose={async () => {
        if (await mayLeave()) onClose()
      }}
      size={editing ? "lg" : "md"}
      title={title}
      leading={<RecordAvatar name={lead?.name ?? name ?? ""} size="lg" />}
      description={
        lead ? (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {row && <StageBadge label={row.stage} category={row.stageCategory} />}
            {lead.archived && <Badge variant="outline">Archived</Badge>}
            <span>{lead.jobRole || "No position added"}</span>
          </span>
        ) : undefined
      }
      toolbar={
        lead && !editing ? (
          <div className="flex flex-wrap gap-2 empty:hidden">
            {lead.phone && (
              <a className={buttonVariants({ size: "sm", variant: "outline" })} href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>
                <PhoneIcon />
                Call
              </a>
            )}
            {editable && row && (
              <>
                <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => onStage(row)}>
                  <RouteIcon />
                  Change stage
                </Button>
                {row.stageCategory !== "won" && row.stageCategory !== "lost" && (
                  <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => onFollowUp(row)}>
                    <CalendarClockIcon />
                    Follow-up
                  </Button>
                )}
                <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => setTab("cvs")}>
                  <Share2Icon />
                  Share CV
                </Button>
                <Button className={buttonVariants({ size: "sm" })} onClick={() => setWantsEdit(true)} disabled={wantsEdit} aria-busy={wantsEdit}>
                  <PencilIcon />
                  Edit
                </Button>
              </>
            )}
            {canArchive && !lead.archived && (
              <Menu>
                <MenuTrigger
                  aria-label="More actions"
                  disabled={archiving}
                  className={buttonVariants({ size: "icon-sm", variant: "ghost" })}
                >
                  <MoreHorizontalIcon />
                </MenuTrigger>
                <MenuContent align="end" sideOffset={6} className={cn(POPUP, "min-w-48")}>
                  <MenuItem className={cn(MENU_ITEM, "text-destructive [&_svg]:text-destructive")} onClick={() => void archive()}>
                    <ArchiveIcon />
                    Archive candidate
                  </MenuItem>
                </MenuContent>
              </Menu>
            )}
          </div>
        ) : undefined
      }
      scrollKey={`${id}:${editing ? "edit" : tab}`}
    >
      {query.isError ? (
        <div className="space-y-3">
          <p className="text-muted-foreground">This candidate could not be loaded. Check your connection and try again.</p>
          <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : query.isSuccess && !detail ? (
        <p className="text-muted-foreground">This candidate could not be found. The record may have been removed.</p>
      ) : !detail || !lead ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading candidate">
          <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
          <Skeleton className="h-9 w-64" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : editing ? (
        <ValidatedForm
          key={`${editing.lead.id}:${editing.lead.version}`}
          errorTitle="Candidate not saved"
          className="grid gap-4"
          onDirtyChange={onDirtyChange}
          action={async (form) => {
            const r = await updateRecruitmentLead(form)
            if (!r.ok) {
              void queryClient.invalidateQueries({ queryKey: candidateDetailQuery(id).queryKey, refetchType: "none" })
              return { error: r.error, fields: r.fields }
            }
            unsaved.current = false
            toast.success("Changes saved.", { id: "candidate-saved" })
            recordsChanged()
            const fresh = await queryClient.fetchQuery({ ...candidateDetailQuery(id), staleTime: 0 }).catch(() => null)
            if (fresh) onSaved(rowOfDetail(fresh, stages))
            setEditing(null)
          }}
        >
          <input type="hidden" name="id" value={editing.lead.id} />
          <input type="hidden" name="leadType" value="candidate" />
          <input type="hidden" name="version" value={editing.lead.version} />
          <CvAutofill availability={cvAutofill} />
          <CandidateFields
            sources={editing.sources.map((x) => ({ value: String(x.id), label: x.name }))}
            stages={editing.stages.map((x) => ({ value: String(x.id), label: x.label }))}
            today={today}
            suggestions={suggestions}
            values={editing.lead}
          />
          <div className="sticky -bottom-5 z-10 -mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border bg-card px-5 py-3 sm:-mx-6 sm:px-6">
            <Button
              className={buttonVariants({ size: "lg", variant: "outline" })}
              onClick={async () => {
                if (await mayLeave()) setEditing(null)
              }}
            >
              Cancel
            </Button>
            <SubmitButton>Save changes</SubmitButton>
          </div>
        </ValidatedForm>
      ) : (
        <Tabs value={tab} onValueChange={(v) => setTab(v as ProfileTab)} className="grid gap-4">
          <TabsList aria-label="Candidate details" className="flex w-fit rounded-full bg-muted p-1 max-sm:w-full">
            <TabsTab value="overview" className={TAB}>
              Overview
            </TabsTab>
            <TabsTab value="cvs" className={TAB}>
              CVs &amp; vacancies
            </TabsTab>
            <TabsTab value="history" className={TAB}>
              History
            </TabsTab>
          </TabsList>
          <TabsPanel value="overview">
            <Overview detail={detail} today={today} />
          </TabsPanel>
          <TabsPanel value="cvs">
            <CandidateJobs candidateId={id} name={lead.name} canEdit={editable} />
          </TabsPanel>
          <TabsPanel value="history">
            <History detail={detail} />
          </TabsPanel>
        </Tabs>
      )}
    </RecordDialog>
  )
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-3 text-label font-semibold">{children}</h3>
}

function Overview({ detail, today }: { detail: CandidateDetail; today: string }) {
  const { lead } = detail
  const source = detail.sources.find((x) => x.id === lead.sourceId)?.name
  const extra = Object.entries(lead.extra ?? {}).map(([label, v]) => ({ label, value: v === null || v === "" ? null : String(v) }))
  const dates = LEAD_DATE_FIELDS.candidate.map((f) => ({ label: f.label, value: lead.dates[f.key] ? formatDate(lead.dates[f.key]) : null }))
  return (
    <div className="space-y-4">
      {lead.archived && (
        <p role="status" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive">
          Archived on {formatDate(lead.archivedAt)}
          {lead.archiveReason ? ` — ${lead.archiveReason}` : ""}. An administrator can restore it from Archived records.
        </p>
      )}
      <Facts
        hideEmpty
        items={[
          {
            label: "Phone",
            value: lead.phone && (
              <a className="text-primary underline-offset-4 hover:underline" href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>
                {lead.phone}
              </a>
            ),
          },
          {
            label: "Email",
            value: lead.email && (
              <a className="inline-flex items-center gap-1.5 text-primary underline-offset-4 hover:underline" href={`mailto:${lead.email}`}>
                <MailIcon aria-hidden className="size-3.5 shrink-0" />
                {lead.email}
              </a>
            ),
          },
          { label: "Location", value: lead.location },
          { label: "Assigned to", value: lead.assignedTo },
          { label: "Next follow-up", value: lead.nextFollowUp && <FollowUpText date={lead.nextFollowUp} today={today} due /> },
          { label: "Enquiry date", value: formatDate(lead.enquiryDate) },
          { label: "Lead source", value: source },
          { label: "CRM ID", value: lead.externalId },
          { label: "Contact person", value: lead.contactPerson },
          { label: "Reason not selected", value: lead.nonConversionReason, wide: true },
          { label: "Notes", value: lead.notes, wide: true },
        ]}
      />
      {dates.some((x) => x.value) && (
        <section className="border-t border-border pt-4">
          <Heading>Important dates</Heading>
          <Facts hideEmpty items={dates} />
        </section>
      )}
      {extra.some((x) => x.value) && (
        <section className="border-t border-border pt-4">
          <Heading>Other columns from the imported file</Heading>
          <Facts hideEmpty items={extra} />
        </section>
      )}
    </div>
  )
}

function History({ detail }: { detail: CandidateDetail }) {
  const { lead, events, snapshots } = detail
  const newestFirst = events.map((e, i) => ({ e, first: i === 0 && !lead.origin.imported })).reverse()
  return (
    <div className="space-y-6">
      <section aria-label="Stage history">
        <Heading>Stage history</Heading>
        {newestFirst.length ? (
          <ol className="space-y-4 border-l border-border pl-5">
            {newestFirst.map(({ e, first }, i) => {
              const text = stageEventText(e, { entry: first })
              return (
                <li key={`${e.stage}|${e.date}|${e.source}`} className="relative">
                  <span
                    aria-hidden
                    className={`absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full ring-4 ring-card ${i === 0 ? "bg-primary" : "bg-input"}`}
                  />
                  <p className="font-medium">{e.stage}</p>
                  <p className="text-caption text-muted-foreground">
                    {text.when} · {text.badge}
                  </p>
                </li>
              )
            })}
          </ol>
        ) : (
          <p className="text-muted-foreground">No stage changes recorded yet.</p>
        )}
      </section>
      <p className="border-t border-border pt-4 text-caption text-muted-foreground">
        {originText(lead.origin)} on {formatDate(lead.origin.at)}.
        {snapshots.length > 0 && ` Seen in imports: ${snapshots.map((x) => `${formatDate(x.asOf)} (${x.stage})`).join(", ")}.`}
      </p>
    </div>
  )
}
