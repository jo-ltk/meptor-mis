"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@ui-sdk/react/button"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import {
  ArchiveIcon,
  BriefcaseIcon,
  CalendarClockIcon,
  MailIcon,
  MessageSquareTextIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PhoneIcon,
  RouteIcon,
  UserPlusIcon,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { confirmDialog, confirmWithReason } from "@/components/confirm-dialog"
import { confirmDiscard, SubmitButton, ValidatedForm, type Option } from "@/components/form/form-kit"
import { LoadingTimeoutNotice } from "@/components/loading-timeout"
import { RecordDialog } from "@/components/records/record-dialog"
import { Facts, RecordAvatar, type Fact } from "@/components/records/record-parts"
import { StageBadge } from "@/components/sdk/stage-badge"
import { MENU_ITEM, POPUP } from "@/components/sdk/styles"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatDate } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"
import { highestMilestoneStage, LEAD_DATE_FIELDS, readLeadDates } from "@/lib/lead-milestones"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { isFinished, LEAD_WORDS, leadHistory, readNotes, stageQuestion, type HistoryItem, type LeadRow, type LeadStage } from "@/lib/recruitment/lead-view"
import { originText, stageEventText } from "@/lib/stage-history"
import { answerOf } from "@/lib/use-action"
import { useOpen } from "@/lib/use-open"
import { cn } from "@/lib/utils"
import { archiveLead, updateRecruitmentLead } from "../leads-actions"
import { FollowUpText } from "./follow-up-text"
import { leadDetailQuery, type LeadDetail } from "./lead-detail"

const TAB =
  "h-8 flex-1 cursor-pointer rounded-full px-3 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-card aria-selected:text-foreground aria-selected:shadow-card"
const SMALL = buttonVariants({ size: "sm", variant: "outline" })
const LINK = "text-primary underline-offset-4 hover:underline"
const upper = (s: string) => s[0].toUpperCase() + s.slice(1)
const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`

type Lead = LeadDetail["lead"]
/** The stage this save ends at, as the server works it out: the chosen one, or a later one that a changed date proves. */
function editQuestion(type: LeadType, { lead, stages }: LeadDetail, form: FormData) {
  const from = stages.find((x) => x.id === lead.stageId)
  const chosen = stages.find((x) => String(x.id) === form.get("stageId"))
  if (!from || !chosen) return null
  const typed = Object.entries(readLeadDates(type, (k) => String(form.get(k) ?? "")))
  const reached = highestMilestoneStage(stages, Object.fromEntries(typed.filter(([k, v]) => lead.dates[k] !== v)))
  const to = reached && (chosen.rank === null || reached.rank! > chosen.rank) ? reached : chosen
  return stageQuestion(type, lead.name, from, to)
}

type Tools<R> = { row: R; editable: boolean; setTab: (tab: string) => void }

/** One record in a popup, whatever its type: details, history, and the full form behind Edit. The rest is what the type adds. */
export function LeadProfile<R extends LeadRow>({
  type,
  id,
  name,
  open,
  initialTab = "overview",
  startEditing,
  startFollowUp = false,
  today,
  stages,
  canEdit,
  canArchive,
  rowOf,
  subtitle,
  facts,
  hiddenExtra,
  tabs = [],
  history = (detail) => <LeadHistory detail={detail} />,
  tools,
  menu,
  fields,
  archiveNote = "",
  onClose,
  onStage,
  onFollowUp,
  onSaved,
  onArchived,
}: {
  type: LeadType
  id: string
  /** Known from the list, shown while the rest loads. */
  name?: string
  /** False while a quick action opened from here is on screen; the record comes back after it. */
  open: boolean
  initialTab?: string
  /** The field to start in. */
  startEditing?: string
  /** Ask for the follow-up as soon as the record is there. */
  startFollowUp?: boolean
  today: string
  stages: LeadStage[]
  canEdit: boolean
  canArchive: boolean
  rowOf: (detail: LeadDetail) => R
  subtitle: (lead: Lead) => string
  /** What only this type records, between the contact details and the rest. */
  facts: (lead: Lead) => Fact[]
  /** An extra column that is already shown as a fact. */
  hiddenExtra?: string
  /** Between Overview and History. */
  tabs?: { value: string; label: string; panel: (t: Tools<R> & { lead: Lead }) => React.ReactNode }[]
  history?: (detail: LeadDetail) => React.ReactNode
  /** Buttons only this type has, before Edit. */
  tools?: (t: Tools<R>) => React.ReactNode
  menu?: (lead: Lead) => React.ReactNode
  fields: (p: { values: Lead; sources: Option[]; stages: Option[]; today: string; focus: string }) => React.ReactNode
  archiveNote?: string
  onClose: () => void
  onStage: (row: R) => void
  onFollowUp: (row: R) => void
  onSaved: (row: R) => void
  onArchived: (id: string) => void
}) {
  const { one } = LEAD_WORDS[type]
  const queryClient = useQueryClient()
  const recordsChanged = useRecordsChanged()
  const [tab, setTab] = useState(initialTab)
  const [wantsEdit, setWantsEdit] = useState(startEditing ?? null)
  // The copy being edited: a newer one read in the background must not replace what is being typed. The server refuses a save
  // made from an older copy.
  const [editing, setEditing] = useState<{ detail: LeadDetail; focus: string } | null>(null)
  const [archiving, setArchiving] = useState(false)
  const actions = useOpen()
  const unsaved = useRef(false)
  const asking = useRef(false)
  // Stable: a new function on each render reported the old "unsaved" again after the save, and closing then asked about it.
  const onDirtyChange = useCallback((dirty: boolean) => {
    unsaved.current = dirty
  }, [])

  const detailQuery = leadDetailQuery(id, type)
  const query = useQuery(detailQuery)
  const detail = query.data ?? null
  const lead = detail?.lead
  const editable = canEdit && !!lead && !lead.archived
  if (wantsEdit && detail && !query.isFetching) {
    setWantsEdit(null)
    if (editable) setEditing({ detail, focus: wantsEdit })
  }
  const row = detail ? rowOf(detail) : null
  const finished = isFinished(row?.stageCategory)
  const followUpAsked = useRef(!startFollowUp)
  useEffect(() => {
    if (followUpAsked.current || !row || !editable || finished) return
    followUpAsked.current = true
    onFollowUp(row)
  }, [row, editable, finished, onFollowUp])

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
      description: `The ${one} leaves all lists, reports and exports${archiveNote}. The history is kept, and an administrator can restore the record later.`,
      reason: { label: "Reason (required)", minLength: 3, maxLength: 500 },
      confirmLabel: `Archive ${one}`,
      destructive: true,
    })
    if (!reason) return
    setArchiving(true)
    const r = await answerOf(() => archiveLead({ id, reason }))
    setArchiving(false)
    if (!r.ok) return void toast.error(r.error, { id: "lead-saved" })
    recordsChanged()
    toast.success(`${upper(one)} archived.`, {
      id: "lead-saved",
      description: "An administrator can restore it from Archived records.",
      duration: 8000,
    })
    onArchived(id)
  }

  const shownName = lead?.name ?? name
  const about = lead ? subtitle(lead) : ""
  const extraMenu = lead && menu?.(lead)

  return (
    <RecordDialog
      open={open}
      onRequestClose={async () => {
        if (await mayLeave()) onClose()
      }}
      size={editing ? "lg" : "md"}
      title={
        editing ? `Edit ${editing.detail.lead.name}` : query.isSuccess && !detail ? `${upper(one)} not found` : (shownName ?? "Loading…")
      }
      leading={<RecordAvatar name={shownName ?? ""} size="lg" />}
      description={
        lead ? (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {row && <StageBadge label={row.stage} category={row.stageCategory} />}
            {lead.archived && <Badge variant="outline">Archived</Badge>}
            {about && <span>{about}</span>}
          </span>
        ) : undefined
      }
      toolbar={
        lead && !editing ? (
          <div className="flex flex-wrap gap-2 *:grow empty:hidden">
            {lead.phone && (
              <a className={SMALL} href={tel(lead.phone)}>
                <PhoneIcon />
                Call
              </a>
            )}
            {editable && row && (
              <>
                <Button className={SMALL} onClick={() => onStage(row)}>
                  <RouteIcon />
                  Change stage
                </Button>
                {(!finished || type !== "candidate") && (
                  <Button className={finished || tools ? SMALL : buttonVariants({ size: "sm" })} onClick={() => onFollowUp(row)}>
                    {finished ? <MessageSquareTextIcon /> : <CalendarClockIcon />}
                    {finished ? "Add note" : "Follow-up"}
                  </Button>
                )}
                {tools?.({ row, editable, setTab })}
              </>
            )}
            {!lead.archived && (editable || canArchive || extraMenu) && (
              <Menu {...actions}>
                <MenuTrigger
                  aria-label="More actions"
                  disabled={archiving || !!wantsEdit}
                  aria-busy={!!wantsEdit}
                  className={cn(buttonVariants({ size: "icon-sm", variant: "ghost" }), "grow-0!")}
                >
                  <MoreHorizontalIcon />
                </MenuTrigger>
                <MenuContent align="end" sideOffset={6} className={cn(POPUP, "min-w-48")}>
                  {editable && (
                    <MenuItem className={MENU_ITEM} onClick={() => setWantsEdit("name")}>
                      <PencilIcon />
                      Edit
                    </MenuItem>
                  )}
                  {extraMenu}
                  {canArchive && (
                    <MenuItem className={cn(MENU_ITEM, "text-destructive [&_svg]:text-destructive")} onClick={() => void archive()}>
                      <ArchiveIcon />
                      Archive {one}
                    </MenuItem>
                  )}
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
          <p className="text-muted-foreground">This {one} could not be loaded. Check your connection and try again.</p>
          <Button className={SMALL} onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : query.isSuccess && !detail ? (
        <p className="text-muted-foreground">This {one} could not be found. The record may have been removed.</p>
      ) : !detail || !lead || !row ? (
        <div className="wait-in space-y-4" aria-busy="true" aria-label={`Loading ${one}`}>
          <LoadingTimeoutNotice onRetry={() => void query.refetch({ cancelRefetch: true })} />
          <Skeleton className="h-9 w-64" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : editing ? (
        <ValidatedForm
          key={`${editing.detail.lead.id}:${editing.detail.lead.version}`}
          errorTitle={`${upper(one)} not saved`}
          className="grid gap-4"
          onDirtyChange={onDirtyChange}
          beforeSubmit={async (form) => {
            const question = editQuestion(type, editing.detail, form)
            if (!question) return true
            form.set("confirmStage", "yes")
            return confirmDialog(question)
          }}
          action={async (form) => {
            const r = await updateRecruitmentLead(form)
            if (!r.ok) {
              void queryClient.invalidateQueries({ queryKey: detailQuery.queryKey, refetchType: "none" })
              return { error: r.error, fields: r.fields }
            }
            recordsChanged()
            const fresh = await queryClient.fetchQuery({ ...detailQuery, staleTime: 0 }).catch(() => null)
            if (fresh) onSaved(rowOf(fresh))
            // Only now: the form still reports its typed values as unsaved while it is on screen.
            unsaved.current = false
            setEditing(null)
            // Last: Escape pressed on seeing this must find the record, not the form on its way out.
            toast.success("Changes saved.", { id: "lead-saved" })
          }}
        >
          <input type="hidden" name="id" value={editing.detail.lead.id} />
          <input type="hidden" name="leadType" value={type} />
          <input type="hidden" name="version" value={editing.detail.lead.version} />
          {fields({
            values: editing.detail.lead,
            sources: editing.detail.sources.map((x) => ({ value: String(x.id), label: x.name })),
            stages: editing.detail.stages.map((x) => ({ value: String(x.id), label: x.label })),
            today,
            focus: editing.focus,
          })}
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
        <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="grid gap-4">
          <TabsList aria-label={`${upper(one)} details`} className="flex w-fit rounded-full bg-muted p-1 max-sm:w-full">
            {[{ value: "overview", label: "Overview" }, ...tabs, { value: "history", label: "History" }].map((x) => (
              <TabsTab key={x.value} value={x.value} className={TAB}>
                {x.label}
              </TabsTab>
            ))}
          </TabsList>
          <TabsPanel value="overview">
            <Overview
              detail={detail}
              today={today}
              type={type}
              facts={facts(lead)}
              hiddenExtra={hiddenExtra}
              onAddContact={editable && type !== "candidate" ? () => setWantsEdit("contactPerson") : undefined}
            />
          </TabsPanel>
          {tabs.map((x) => (
            <TabsPanel key={x.value} value={x.value}>
              {x.panel({ row, lead, editable, setTab })}
            </TabsPanel>
          ))}
          <TabsPanel value="history">{history(detail)}</TabsPanel>
        </Tabs>
      )}
    </RecordDialog>
  )
}

function Section({ title, items }: { title: string; items: Fact[] }) {
  if (!items.some((x) => x.value)) return null
  return (
    <section className="border-t border-border pt-4">
      <h3 className="mb-3 text-label font-semibold">{title}</h3>
      <Facts hideEmpty items={items} />
    </section>
  )
}

function Overview({
  detail,
  today,
  type,
  facts,
  hiddenExtra,
  onAddContact,
}: {
  detail: LeadDetail
  today: string
  type: LeadType
  facts: Fact[]
  hiddenExtra?: string
  onAddContact?: () => void
}) {
  const { lead } = detail
  const { conversations, rest } = readNotes(lead.notes)
  const extra = Object.entries(lead.extra ?? {})
    .filter(([label]) => label.trim().toLowerCase() !== hiddenExtra)
    .map(([label, v]) => ({ label, value: v === null || v === "" ? null : String(v) }))
  return (
    <div className="space-y-4">
      {lead.archived && (
        <p role="status" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-destructive">
          Archived on {formatDate(lead.archivedAt)}
          {lead.archiveReason ? ` — ${lead.archiveReason}` : ""}. An administrator can restore it from Archived records.
        </p>
      )}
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
          {
            label: "Contact person",
            value:
              lead.contactPerson ||
              (onAddContact && (
                <Button className={cn("cursor-pointer rounded-sm", LINK)} onClick={onAddContact}>
                  Add contact person
                </Button>
              )),
          },
          {
            label: "Phone",
            value: lead.phone && (
              <a className={LINK} href={tel(lead.phone)}>
                {lead.phone}
              </a>
            ),
          },
          {
            label: "Email",
            long: true,
            value: lead.email && (
              <a className={cn("inline-flex items-center gap-1.5", LINK)} href={`mailto:${lead.email}`}>
                <MailIcon aria-hidden className="size-3.5 shrink-0" />
                {lead.email}
              </a>
            ),
          },
          ...facts,
          { label: "Location", value: lead.location },
          { label: "Assigned to", value: lead.assignedTo },
          { label: "Next follow-up", value: lead.nextFollowUp && <FollowUpText date={lead.nextFollowUp} today={today} due /> },
          { label: "Enquiry date", value: formatDate(lead.enquiryDate) },
          { label: "Lead source", value: detail.sources.find((x) => x.id === lead.sourceId)?.name },
          { label: "CRM ID", value: lead.externalId },
          { label: type === "candidate" ? "Reason not selected" : "Reason not converted", value: lead.nonConversionReason, wide: true },
          { label: "Notes", value: rest, wide: true },
        ]}
      />
      <Section
        title="Important dates"
        items={LEAD_DATE_FIELDS[type].map((f) => ({ label: f.label, value: lead.dates[f.key] ? formatDate(lead.dates[f.key]) : null }))}
      />
      <Section title="Other columns from the imported file" items={extra} />
    </div>
  )
}

const KIND: Record<HistoryItem["kind"], { icon: LucideIcon; label: string }> = {
  conversation: { icon: MessageSquareTextIcon, label: "Conversation" },
  stage: { icon: RouteIcon, label: "Stage" },
  vacancy: { icon: BriefcaseIcon, label: "Vacancy" },
  cv: { icon: UserPlusIcon, label: "Candidate" },
}

export const stageHistory = ({ events, lead }: LeadDetail) =>
  events.map((e, i) => {
    const text = stageEventText(e, { entry: i === 0 && !lead.origin.imported })
    return { date: e.date, title: `Stage: ${e.stage}`, detail: `${text.when} · ${text.badge}` }
  })

/** Everything that happened, newest first. `items` when the type adds its own events. */
export function LeadHistory({
  detail,
  items = leadHistory({ notes: detail.lead.notes, stages: stageHistory(detail) }),
}: {
  detail: LeadDetail
  items?: HistoryItem[]
}) {
  const { lead, snapshots } = detail
  return (
    <div className="space-y-6">
      {items.length ? (
        <ol aria-label={`${upper(LEAD_WORDS[lead.leadType as LeadType].one)} history`} className="space-y-5">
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
        <p className="text-muted-foreground">Nothing has happened yet.</p>
      )}
      <p className="border-t border-border pt-4 text-caption text-muted-foreground">
        {originText(lead.origin)} on {formatDate(lead.origin.at)}.
        {snapshots.length > 0 && ` Seen in imports: ${snapshots.map((x) => `${formatDate(x.asOf)} (${x.stage})`).join(", ")}.`}
      </p>
    </div>
  )
}
