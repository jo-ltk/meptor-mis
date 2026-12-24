"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArchiveIcon,
  BriefcaseIcon,
  Building2Icon,
  CalendarClockIcon,
  MailIcon,
  MessageSquareTextIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  RouteIcon,
  UserPlusIcon,
} from "lucide-react"
import { toast } from "sonner"
import { confirmWithReason } from "@/components/confirm-dialog"
import { confirmDiscard, SubmitButton, ValidatedForm } from "@/components/form/form-kit"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { RecordDialog } from "@/components/records/record-dialog"
import { Facts, RecordAvatar } from "@/components/records/record-parts"
import { StageBadge } from "@/components/sdk/stage-badge"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatDate } from "@/lib/dates"
import { SUBMISSION_OUTCOME_LABEL, type SubmissionOutcome } from "@/lib/domain"
import { LEAD_DATE_FIELDS } from "@/lib/lead-milestones"
import { useRecordsChanged } from "@/lib/query/records-changed"
import {
  employerHistory,
  industryOf,
  readNotes,
  type EmployerRow,
  type EmployerStage,
  type HistoryItem,
} from "@/lib/recruitment/employer-view"
import { originText, stageEventText } from "@/lib/stage-history"
import { answerOf } from "@/lib/use-action"
import { FollowUpText } from "../candidates/follow-up-text"
import { archiveLead, updateRecruitmentLead } from "../leads-actions"
import type { VacancyFormValues } from "../vacancies/vacancy-form-values"
import { employerDetailQuery, employerRecruitmentQuery, rowOfDetail, type EmployerDetail } from "./employer-detail"
import { EmployerFields, type EmployerSuggestions } from "./employer-fields"
import { EmployerVacancies } from "./employer-vacancies"

export type ProfileTab = "overview" | "vacancies" | "history"
export type EditFocus = "name" | "contactPerson"

export function EmployerProfile({
  id,
  known,
  open,
  tab,
  onTab,
  startEditing,
  today,
  stages,
  suggestions,
  withVacancies,
  showBusinessDevelopment,
  canEdit,
  canArchive,
  onClose,
  onStage,
  onFollowUp,
  onVacancy,
  onConnect,
  onChanged,
  onSaved,
  onArchived,
}: {
  id: string
  /** The row on the list, shown while the rest loads. */
  known?: EmployerRow
  /** False while a quick action opened from here is on screen; the profile comes back after it. */
  open: boolean
  tab: ProfileTab
  onTab: (tab: ProfileTab) => void
  startEditing?: EditFocus
  today: string
  stages: EmployerStage[]
  suggestions: EmployerSuggestions
  withVacancies: boolean
  showBusinessDevelopment: boolean
  canEdit: boolean
  canArchive: boolean
  onClose: () => void
  onStage: (row: EmployerRow) => void
  onFollowUp: (row: EmployerRow) => void
  onVacancy: (row: EmployerRow, vacancy?: VacancyFormValues) => void
  onConnect: (row: EmployerRow, vacancyId?: string) => void
  onChanged: () => void
  onSaved: (row: EmployerRow) => void
  onArchived: (id: string) => void
}) {
  const queryClient = useQueryClient()
  const recordsChanged = useRecordsChanged()
  const [wantsEdit, setWantsEdit] = useState<EditFocus | null>(startEditing ?? null)
  // The copy being edited: a newer one read in the background must not replace what is being typed. The server refuses a save
  // made from an older copy.
  const [editing, setEditing] = useState<{ detail: EmployerDetail; focus: EditFocus } | null>(null)
  const [archiving, setArchiving] = useState(false)
  const unsaved = useRef(false)
  const asking = useRef(false)

  const query = useQuery(employerDetailQuery(id))
  const detail = query.data ?? null
  const lead = detail?.lead
  const editable = canEdit && !!lead && !lead.archived
  if (wantsEdit && detail && !query.isFetching) {
    setWantsEdit(null)
    if (editable) setEditing({ detail, focus: wantsEdit })
  }
  const row = detail ? rowOfDetail(detail, stages, known) : null
  const finished = row?.stageCategory === "won" || row?.stageCategory === "lost"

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
        "The employer leaves all lists, reports and exports, and its open vacancies are closed. The history is kept, and an administrator can restore the record later.",
      reason: { label: "Reason (required)", minLength: 3, maxLength: 500 },
      confirmLabel: "Archive employer",
      destructive: true,
    })
    if (!reason) return
    setArchiving(true)
    const r = await answerOf(() => archiveLead({ id, reason }))
    setArchiving(false)
    if (!r.ok) return void toast.error(r.error, { id: "employer-saved" })
    recordsChanged()
    toast.success("Employer archived.", {
      id: "employer-saved",
      description: "An administrator can restore it from Archived records.",
      duration: 8000,
    })
    onArchived(id)
  }

  const name = lead?.name ?? known?.name
  const editingLead = editing?.detail.lead
  const subtitle = lead ? [industryOf(lead.extra), lead.location].filter(Boolean).join(" · ") : ""

  return (
    <RecordDialog
      open={open}
      onRequestClose={async () => {
        if (await mayLeave()) onClose()
      }}
      title={editingLead ? `Edit ${editingLead.name}` : query.isSuccess && !detail ? "Employer not found" : (name ?? "Loading…")}
      leading={<RecordAvatar name={name ?? ""} size="lg" />}
      description={
        lead ? (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {row && <StageBadge label={row.stage} category={row.stageCategory} />}
            {lead.archived && <Badge variant="outline">Archived</Badge>}
            {subtitle && <span>{subtitle}</span>}
          </span>
        ) : undefined
      }
      toolbar={
        lead && !editing ? (
          <div className="flex flex-wrap gap-2 empty:hidden">
            {lead.phone && (
              <Button size="sm" variant="outline" nativeButton={false} render={<a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} />}>
                <PhoneIcon />
                Call
              </Button>
            )}
            {editable && row && (
              <>
                <Button size="sm" variant="outline" onClick={() => onStage(row)}>
                  <RouteIcon />
                  Change stage
                </Button>
                <Button size="sm" variant="outline" onClick={() => onFollowUp(row)}>
                  {finished ? <MessageSquareTextIcon /> : <CalendarClockIcon />}
                  {finished ? "Add note" : "Follow-up"}
                </Button>
                {withVacancies && (
                  <Button size="sm" variant="outline" onClick={() => onConnect(row)}>
                    <UserPlusIcon />
                    Connect candidate
                  </Button>
                )}
                <Button size="sm" onClick={() => setWantsEdit("name")} disabled={!!wantsEdit} aria-busy={!!wantsEdit}>
                  <PencilIcon />
                  Edit
                </Button>
              </>
            )}
            {!lead.archived && (canArchive || showBusinessDevelopment) && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="More actions" disabled={archiving} />}>
                  <MoreHorizontalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-56">
                  {showBusinessDevelopment && (
                    <DropdownMenuItem render={<Link href={`/dashboard/companies?q=${encodeURIComponent(lead.name)}`} />}>
                      <Building2Icon />
                      Find in Business Development
                    </DropdownMenuItem>
                  )}
                  {canArchive && (
                    <DropdownMenuItem variant="destructive" onClick={() => void archive()}>
                      <ArchiveIcon />
                      Archive employer
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        ) : undefined
      }
      scrollKey={`${id}:${editing ? "edit" : tab}`}
    >
      {query.isError ? (
        <div className="space-y-3">
          <p className="text-muted-foreground">This employer could not be loaded. Check your connection and try again.</p>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : query.isSuccess && !detail ? (
        <p className="text-muted-foreground">This employer could not be found. The record may have been removed.</p>
      ) : !detail || !lead || !row ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading employer">
          <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
          <Skeleton className="h-9 w-64" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : editing && editingLead ? (
        <ValidatedForm
          key={`${editingLead.id}:${editingLead.version}`}
          errorTitle="Employer not saved"
          className="grid gap-6"
          onDirtyChange={(dirty) => {
            unsaved.current = dirty
          }}
          action={async (form) => {
            const r = await updateRecruitmentLead(form)
            if (!r.ok) {
              void queryClient.invalidateQueries({ queryKey: employerDetailQuery(id).queryKey, refetchType: "none" })
              return { error: r.error, fields: r.fields }
            }
            recordsChanged()
            const fresh = await queryClient.fetchQuery({ ...employerDetailQuery(id), staleTime: 0 }).catch(() => null)
            if (fresh) onSaved(rowOfDetail(fresh, stages, known))
            // Only now: the form still reports its typed values as unsaved each time it renders.
            unsaved.current = false
            setEditing(null)
            toast.success("Changes saved.", { id: "employer-saved" })
          }}
        >
          <input type="hidden" name="id" value={editingLead.id} />
          <input type="hidden" name="leadType" value="employer" />
          <input type="hidden" name="version" value={editingLead.version} />
          <EmployerFields
            sources={editing.detail.sources.map((x) => ({ value: String(x.id), label: x.name }))}
            stages={editing.detail.stages.map((x) => ({ value: String(x.id), label: x.label }))}
            today={today}
            suggestions={suggestions}
            values={editingLead}
            focus={editing.focus}
          />
          <div className="sticky -bottom-5 z-10 -mx-5 -mb-5 flex justify-end gap-2 border-t border-border bg-card px-5 py-3 sm:-mx-6 sm:px-6">
            <Button
              type="button"
              size="lg"
              variant="outline"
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
        <Tabs value={tab} onValueChange={(v) => onTab(v as ProfileTab)} className="gap-5">
          <TabsList aria-label="Employer details" className="max-sm:w-full">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="vacancies">Vacancies</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="overview">
            <Overview detail={detail} today={today} onAddContact={editable ? () => setWantsEdit("contactPerson") : undefined} />
          </TabsContent>
          <TabsContent value="vacancies">
            {lead.archived ? (
              <p className="text-muted-foreground">Restore this employer to see its vacancies.</p>
            ) : (
              <EmployerVacancies
                employerId={id}
                canEdit={editable}
                canDelete={editable && canArchive}
                onVacancy={(v) => onVacancy(row, v)}
                onConnect={(v) => onConnect(row, v)}
                onChanged={onChanged}
              />
            )}
          </TabsContent>
          <TabsContent value="history">
            <History detail={detail} />
          </TabsContent>
        </Tabs>
      )}
    </RecordDialog>
  )
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-3 text-label font-semibold">{children}</h3>
}

const LINK = "text-primary underline-offset-4 hover:underline"

function Overview({ detail, today, onAddContact }: { detail: EmployerDetail; today: string; onAddContact?: () => void }) {
  const { lead } = detail
  const source = detail.sources.find((x) => x.id === lead.sourceId)?.name
  const { conversations, rest } = readNotes(lead.notes)
  const extra = Object.entries(lead.extra ?? {})
    .filter(([label]) => label.trim().toLowerCase() !== "industry")
    .map(([label, v]) => ({ label, value: v === null || v === "" ? null : String(v) }))
  const dates = LEAD_DATE_FIELDS.employer.map((f) => ({ label: f.label, value: lead.dates[f.key] ? formatDate(lead.dates[f.key]) : null }))
  return (
    <div className="space-y-6">
      {lead.archived && (
        <p role="status" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive">
          Archived on {formatDate(lead.archivedAt)}
          {lead.archiveReason ? ` — ${lead.archiveReason}` : ""}. An administrator can restore it from Archived records.
        </p>
      )}
      <Facts
        items={[
          {
            label: "Contact person",
            value:
              lead.contactPerson ||
              (onAddContact && (
                <button type="button" className={`cursor-pointer rounded-sm ${LINK}`} onClick={onAddContact}>
                  Add contact person
                </button>
              )),
          },
          {
            label: "Phone",
            value: lead.phone && (
              <a className={LINK} href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>
                {lead.phone}
              </a>
            ),
          },
          {
            label: "Email",
            value: lead.email && (
              <a className={`inline-flex items-center gap-1.5 ${LINK}`} href={`mailto:${lead.email}`}>
                <MailIcon aria-hidden className="size-3.5 shrink-0" />
                {lead.email}
              </a>
            ),
          },
          { label: "Positions required", value: lead.positionsRequired },
          { label: "Assigned to", value: lead.assignedTo },
          { label: "Next follow-up", value: lead.nextFollowUp && <FollowUpText date={lead.nextFollowUp} today={today} due /> },
        ]}
      />
      {conversations[0] && (
        <section aria-label="Last conversation" className="rounded-xl bg-muted/50 p-4">
          <p className="text-caption text-muted-foreground">
            Last conversation · {formatDate(conversations[0].date)} · {conversations[0].by}
          </p>
          <p className="mt-1 [overflow-wrap:anywhere]">{conversations[0].text}</p>
        </section>
      )}
      <Facts
        hideEmpty
        items={[
          { label: "Industry", value: industryOf(lead.extra) },
          { label: "Location", value: lead.location },
          { label: "Payment model", value: lead.paymentModel },
          { label: "Fee discussion", value: lead.feeDiscussion },
          { label: "Recruitment status", value: lead.recruitmentStatus },
          { label: "Placement status", value: lead.placementStatus },
          { label: "Enquiry date", value: formatDate(lead.enquiryDate) },
          { label: "Lead source", value: source },
          { label: "CRM ID", value: lead.externalId },
          { label: "Reason not converted", value: lead.nonConversionReason, wide: true },
          { label: "Notes", value: rest, wide: true },
        ]}
      />
      {dates.some((x) => x.value) && (
        <section className="border-t border-border pt-5">
          <Heading>Important dates</Heading>
          <Facts hideEmpty items={dates} />
        </section>
      )}
      {extra.some((x) => x.value) && (
        <section className="border-t border-border pt-5">
          <Heading>Other columns from the imported file</Heading>
          <Facts hideEmpty items={extra} />
        </section>
      )}
    </div>
  )
}

const KIND: Record<HistoryItem["kind"], { icon: typeof PhoneIcon; label: string }> = {
  conversation: { icon: MessageSquareTextIcon, label: "Conversation" },
  stage: { icon: RouteIcon, label: "Stage" },
  vacancy: { icon: BriefcaseIcon, label: "Vacancy" },
  cv: { icon: UserPlusIcon, label: "Candidate" },
}

function History({ detail }: { detail: EmployerDetail }) {
  const { lead, events, snapshots } = detail
  const recruitment = useQuery({ ...employerRecruitmentQuery(lead.id), enabled: !lead.archived })
  const items = employerHistory({
    notes: lead.notes,
    stages: events.map((e, i) => {
      const text = stageEventText(e, { entry: i === 0 && !lead.origin.imported })
      return { date: e.date, title: `Stage: ${e.stage}`, detail: `${text.when} · ${text.badge}` }
    }),
    vacancies: recruitment.data?.vacancies ?? [],
    submissions: (recruitment.data?.submissions ?? []).map((x) => ({
      ...x,
      outcome: SUBMISSION_OUTCOME_LABEL[x.outcome as SubmissionOutcome] ?? x.outcome,
    })),
  })
  return (
    <div className="space-y-6">
      {recruitment.isError && (
        <p className="text-muted-foreground">Vacancies and candidates could not be loaded, so they are missing here.</p>
      )}
      {items.length ? (
        <ol aria-label="Employer history" className="space-y-5">
          {items.map((x, i) => {
            const { icon: Icon, label } = KIND[x.kind]
            return (
              <li key={`${x.kind}|${x.date}|${i}`} className="flex gap-3">
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-primary">
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className="font-medium [overflow-wrap:anywhere]">
                    <span className="sr-only">{label}: </span>
                    {x.title}
                  </p>
                  <p className="text-caption text-muted-foreground">
                    {x.kind === "stage" ? x.detail : [formatDate(x.date), x.detail].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="text-muted-foreground">Nothing has happened yet. Use Follow-up to write down your first conversation.</p>
      )}
      <p className="border-t border-border pt-4 text-caption text-muted-foreground">
        {originText(lead.origin)} on {formatDate(lead.origin.at)}.
        {snapshots.length > 0 && ` Seen in imports: ${snapshots.map((x) => `${formatDate(x.asOf)} (${x.stage})`).join(", ")}.`}
      </p>
    </div>
  )
}
