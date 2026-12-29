"use client"

import { useState } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import { Button } from "@ui-sdk/react/button"
import {
  ArchiveIcon,
  CalendarClockIcon,
  CalendarPlusIcon,
  EyeIcon,
  FileTextIcon,
  MailIcon,
  PencilIcon,
  PhoneIcon,
  RouteIcon,
  Trash2Icon,
  UserRoundIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { cheer } from "@/components/fun/cheer"
import { ListSearch } from "@/components/records/list-parts"
import { EmptyState } from "@/components/empty-state"
import { ActionMenu, type MenuAction } from "@/components/records/action-menu"
import { FilterButton } from "@/components/records/filter-button"
import { NextStepButton } from "@/components/records/next-step-button"
import { RecordAvatar } from "@/components/records/record-parts"
import { LinkTabs } from "@/components/sdk/link-tabs"
import { StageBadge, stagePill } from "@/components/sdk/stage-badge"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { buttonVariants } from "@/components/ui/button"
import { loadOnOpen } from "@/components/ui/on-reach"
import { formatDate } from "@/lib/dates"
import { formatInt } from "@/lib/format"
import { isFinished, LEAD_SORT_LABEL, LEAD_SORTS, LEAD_WORDS, stageQuestion, UNASSIGNED, type LeadRow, type LeadStage } from "@/lib/recruitment/lead-view"
import type { RowStep } from "@/lib/recruitment/next-step"
import { foundIn } from "@/lib/search-match"
import { useAction } from "@/lib/use-action"
import { NAME_TAP } from "@/components/sdk/styles"
import { cn } from "@/lib/utils"
import { askAndArchive, askAndDelete } from "./ask-archive"
import { changeLeadAssignee, changeLeadStage } from "./lead-changes-actions"
import type { LeadListState } from "./use-lead-list"

// Downloaded when one is opened. loadOnOpen() forgets that they are generic, hence the types.
type Dialogs = typeof import("./lead-dialogs")
const StageDialog = loadOnOpen(() => import("./lead-dialogs"), (m) => m.StageDialog) as unknown as Dialogs["StageDialog"]
const FollowUpDialog = loadOnOpen(() => import("./lead-dialogs"), (m) => m.FollowUpDialog) as unknown as Dialogs["FollowUpDialog"]

/** Controls on a row sit above the name's press area, which covers the whole row. */
export const ABOVE = "relative z-10"
/** Looks 36px, takes a 44px thumb. */
const THUMB = "after:absolute after:-inset-y-[5px] after:inset-x-0"
export const LINK = "rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/45"
const upper = (s: string) => s[0].toUpperCase() + s.slice(1)

/** A stage in the list of a dropdown, in its own colour. */
const OPTION_PILL = "rounded-full px-2.5 py-0.5 text-xs font-medium"

/** Phones: every record is a card of its own. */
const CARDS = "max-sm:mt-3 max-sm:grid max-sm:gap-3 max-sm:divide-none"

/** The one list Candidates, Employers, HR Services and the Ads pages show: search, filters, views, rows and the two quick dialogs. */
export function LeadListShell<R extends LeadRow, S>({
  list,
  preload,
  label,
  placeholder,
  short,
  views,
  heads,
  grid,
  emptyHint,
  item,
  stageNote,
  tip,
  children,
}: {
  list: LeadListState<R, S>
  /** Fetches the record popup, once somebody reaches for the list. */
  preload: () => unknown
  label: string
  placeholder: string
  /** The hint on a phone. */
  short?: string
  views: { value: string; label: string }[]
  /** Column names; the last column (the menu) has none. */
  heads: string[]
  /** The columns of a row on a wide screen. */
  grid: string
  emptyHint: string
  item: (row: R, canEdit: boolean) => React.ReactNode
  /** What to know before a record's journey ends. */
  stageNote?: (row: R) => React.ReactNode
  /** A shortcut of this page, shown beside the views while nothing is filtered. */
  tip?: string
  /** The open record and the page's own dialogs. */
  children: React.ReactNode
}) {
  const { query, counts, stages, period, params, links, rows, waiting, quick, canEdit, today, type } = list
  const { one, many } = LEAD_WORDS[type]
  const href = (change: Record<string, string | null>) => {
    const q = new URLSearchParams(params)
    for (const k of ["lead", "lcursor"]) q.delete(k)
    for (const [k, v] of Object.entries(change))
      if (v) q.set(k, v)
      else q.delete(k)
    const qs = q.toString()
    return qs ? `${links.page}?${qs}` : links.page
  }
  const filtered = !!(query.search || query.stageId || query.owner || query.view !== "all" || period)
  const empty = counts.all === 0 && !filtered

  return (
    <>
      <section
        aria-label={label}
        // Phones: no frame around the frames. The tools are one card and each record is one.
        className="@container rounded-2xl border border-border bg-card shadow-card max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none"
        onPointerEnter={preload}
        onFocus={preload}
      >
        {!empty && (
          <div className="grid gap-3 border-b border-border p-4 max-sm:rounded-xl max-sm:border max-sm:bg-card max-sm:p-3 max-sm:shadow-card sm:p-5">
            <div className="flex flex-wrap gap-2">
              <ListSearch aria-label={`Search ${many}`} placeholder={placeholder} short={short} defaultValue={query.search} onTyping={list.onTyping} />
              <FilterButton
                filters={[
                  {
                    name: "Stage",
                    param: "stage",
                    label: "Filter by stage",
                    value: query.stageId ? String(query.stageId) : "",
                    options: [
                      { value: "", label: "Any stage" },
                      ...stages.map((x) => ({ value: String(x.id), label: `${x.label} (${x.count})` })),
                    ],
                  },
                  {
                    name: "Assigned to",
                    param: "owner",
                    label: "Filter by assigned person",
                    value: query.owner,
                    options: [
                      { value: "", label: "Anyone" },
                      { value: UNASSIGNED, label: "Not assigned" },
                      ...list.owners.map((x) => ({ value: x, label: x })),
                    ],
                  },
                  {
                    name: "Order",
                    param: "sort",
                    label: `Sort ${many}`,
                    value: query.sort === "newest" ? "" : query.sort,
                    options: LEAD_SORTS.map((x) => ({ value: x === "newest" ? "" : x, label: LEAD_SORT_LABEL[x] })),
                  },
                ]}
              />
              {list.menu}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="min-w-0 max-sm:w-full">
                <LinkTabs
                  label={`Which ${many} to show`}
                  value={query.stageId && query.view === "all" ? "" : query.view}
                  items={views.map((v) => ({
                    value: v.value,
                    label: `${v.label} (${formatInt(counts[v.value])})`,
                    href: href({ view: v.value === "all" ? null : v.value, stage: null }),
                  }))}
                />
              </div>
              {period && (
                <Link
                  href={links.anyDate}
                  scroll={false}
                  className={cn(LINK, "inline-flex h-9 items-center gap-1.5 rounded-full border border-primary px-3 text-sm font-medium")}
                >
                  Enquired {period}
                  <XIcon aria-hidden className="size-3.5" />
                  <span className="sr-only">(show all dates)</span>
                </Link>
              )}
              {tip && !filtered && <p className="ms-auto text-caption text-muted-foreground max-lg:hidden">{tip}</p>}
              {rows.length > 0 && (filtered || query.sort !== "newest") && (
                <Link
                  href={links.clear}
                  scroll={false}
                  className={cn(LINK, "text-sm font-medium text-primary underline-offset-4 hover:underline sm:ms-auto")}
                >
                  Clear filters
                </Link>
              )}
            </div>
          </div>
        )}

        <div aria-busy={waiting || undefined}>
          {rows.length > 0 ? (
            <>
              <div
                aria-hidden
                className={cn(grid, "hidden border-b border-border bg-table-head px-5 py-3 text-caption font-medium text-table-head-foreground")}
              >
                {heads.map((x) => (
                  <span key={x}>{x}</span>
                ))}
              </div>
              <ul aria-label={`${upper(one)} list`} className={cn("divide-y divide-row-border transition-opacity", CARDS, waiting && "opacity-60")}>
                {rows.map((r) => item(r, canEdit))}
              </ul>
            </>
          ) : waiting ? (
            <p role="status" className="p-10 text-center text-muted-foreground">
              Searching all {many}…
            </p>
          ) : (
            <EmptyState
              bordered={false}
              title={empty ? `Add your first ${one}` : "No matches"}
              description={
                empty
                  ? canEdit
                    ? emptyHint
                    : `${upper(many)} appear here as soon as a manager adds them.`
                  : "Try another name or number, or clear the filters."
              }
              action={
                empty ? (
                  canEdit && (
                    <>
                      <Link href={links.add} className={buttonVariants()}>
                        Add {one}
                      </Link>
                      {links.import && (
                        <Link href={links.import} className={buttonVariants({ variant: "outline" })}>
                          Import from Excel
                        </Link>
                      )}
                    </>
                  )
                ) : (
                  <Link href={links.clear} scroll={false} className={buttonVariants({ variant: "outline" })}>
                    Clear filters
                  </Link>
                )
              }
            />
          )}
        </div>

        {list.total > 0 && <div className="border-t border-border px-4 pb-4 max-sm:mt-3 max-sm:rounded-xl max-sm:border max-sm:bg-card max-sm:px-3 max-sm:pb-0 max-sm:shadow-card sm:px-5">
            {list.pager}
          </div>}

        {list.archived.length > 0 && (
          <section aria-label="Archived matches" className="border-t border-border max-sm:mt-3 max-sm:border-0">
            <div className="px-4 pt-5 pb-3 sm:px-5">
              <h2 className="text-label">Archived matches</h2>
              <p className="text-caption text-muted-foreground">
                {list.archivedMore
                  ? `The ${list.archived.length} most recently archived matches. Search for more letters to see others.`
                  : "Not in the list, counts or reports. An administrator can restore them from Archived records."}
              </p>
            </div>
            <ul className={cn("divide-y divide-row-border border-t border-border max-sm:border-0", CARDS)}>{list.archived.map((r) => item(r, false))}</ul>
          </section>
        )}
      </section>
      {children}
      {quick?.kind === "stage" && (
        <StageDialog
          type={type}
          row={quick.row}
          stages={stages}
          initialStageId={quick.stageId}
          step={quick.step}
          today={today}
          endNote={stageNote?.(quick.row)}
          onClose={() => list.setQuick(null)}
          onSaved={list.savedQuick}
        />
      )}
      {quick?.kind === "follow-up" && (
        <FollowUpDialog
          key={list.quickNonce}
          type={type}
          row={quick.row}
          today={today}
          onClose={() => list.setQuick(null)}
          onSaved={list.savedQuick}
          onPlan={list.planFollowUp}
        />
      )}
    </>
  )
}

/** Twenty rows showed forty small arrows. With a mouse they come on the row in hand; on a touch screen they stay. */
const QUIET =
  "pointer-fine:[&_svg]:absolute pointer-fine:[&_svg]:-end-4.5 pointer-fine:[&_svg]:opacity-0 group-hover/row:[&_svg]:opacity-60 focus-visible:[&_svg]:opacity-60 data-open:[&_svg]:opacity-60"

/** Phone number to call, or else the e-mail address to write to. */
export function ReachLink({ row, className }: { row: { phone: string | null; email?: string | null }; className?: string }) {
  const [href, text, Icon] = row.phone
    ? [`tel:${row.phone.replace(/[^\d+]/g, "")}`, row.phone, PhoneIcon]
    : row.email
      ? [`mailto:${row.email}`, row.email, MailIcon]
      : []
  if (!href || !Icon) return <span className="text-muted-foreground @max-4xl:hidden">No phone</span>
  return (
    <a
      href={href}
      className={cn(
        ABOVE,
        LINK,
        "inline-flex max-w-full items-center gap-2 tabular-nums underline-offset-4 hover:text-primary hover:underline @max-4xl:min-h-11",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{text}</span>
    </a>
  )
}

function NextCell({ row, due, step, run }: { row: LeadRow; due: boolean; step: RowStep; run?: () => void }) {
  if (step.kind === "none" || !run) return <span className="text-muted-foreground @max-4xl:hidden">{step.text}</span>
  return (
    <>
      <NextStepButton
        text={step.text}
        name={row.name}
        waiting={step.waiting}
        late={due}
        onClick={run}
        className="@max-4xl:min-h-11 max-sm:mx-0 max-sm:w-full max-sm:justify-between max-sm:rounded-lg max-sm:bg-accent max-sm:px-3"
      />
      {step.note && <p className="mt-0.5 text-caption text-destructive">{step.note}</p>}
      {step.kind !== "follow-up" && row.nextFollowUp && (
        <p className="mt-0.5 text-caption text-muted-foreground">Follow-up {formatDate(row.nextFollowUp)}</p>
      )}
    </>
  )
}

/** Who looks after the record: picking a name saves it at once. */
function AssigneeCell<R extends LeadRow, S extends { team: string[] }>({ list, row }: { list: LeadListState<R, S>; row: R }) {
  const [pending, run] = useAction()
  const [picked, setPicked] = useState("")
  const now = row.assignedTo?.trim() ?? ""
  const shown = pending ? picked : now
  const { team } = list.suggestions
  // An older import can name someone who is not in the team.
  const names = now && !team.includes(now) ? [now, ...team] : team

  function assign(name: string) {
    if (name === now) return
    setPicked(name)
    void run(async () => {
      const r = await changeLeadAssignee({ type: list.type, id: row.id, version: row.version, assignedTo: name })
      if (!r.ok) return void toast.error(r.error, { id: "lead-saved" })
      list.savedQuick({ ...row, ...r.data })
      toast.success(r.data.assignedTo ? `${row.name} assigned to ${r.data.assignedTo}.` : `${row.name} is not assigned to anyone now.`, {
        id: "lead-saved",
      })
    })
  }

  return (
    <AppDropdown
      aria-label={`Assign ${row.name}. Now: ${shown || "Not assigned"}`}
      value={shown}
      onChange={assign}
      disabled={pending}
      options={[{ value: "", label: "Not assigned" }, ...names.map((x) => ({ value: x, label: x }))]}
      className={cn(
        ABOVE,
        THUMB,
        QUIET,
        "h-9 w-auto max-w-full gap-1 rounded-md border-transparent bg-transparent px-2.5 text-sm shadow-none hover:bg-accent sm:h-8 @max-4xl:max-w-44 @4xl:-ms-2.5",
        !shown && "text-muted-foreground",
      )}
    />
  )
}

/** Picking a stage saves it at once, dated today. "Change stage" in the row menu asks for another day or a reason. */
function StageCell<R extends LeadRow, S extends { team: string[] }>({ list, row }: { list: LeadListState<R, S>; row: R }) {
  const [pending, run] = useAction()
  const [picked, setPicked] = useState<LeadStage>()
  const shown = (pending && picked) || { id: row.stageId, label: row.stage, category: row.stageCategory }

  async function move(id: number) {
    const to = list.stages.find((x) => x.id === id)
    const from = list.stages.find((x) => x.id === row.stageId)
    if (!to || id === row.stageId) return
    // Only a stage that takes a record out of the reports asks first.
    const question = from ? stageQuestion(list.type, row.name, from, to) : null
    if (question && !(await confirmDialog(question))) return
    setPicked(to)
    void run(async () => {
      const r = await changeLeadStage({
        type: list.type,
        id: row.id,
        version: row.version,
        stageId: id,
        date: list.today,
        reason: "",
        confirmed: !!question,
      })
      if (!r.ok) return void toast.error(r.error, { id: "lead-saved" })
      list.savedQuick({ ...row, ...r.data })
      if (list.type === "candidate" && to.category === "won" && from?.category !== "won") cheer("balloons")
      toast.success(`${row.name} moved to ${r.data.stage}.`, {
        id: "lead-saved",
        description: row.nextFollowUp && !r.data.nextFollowUp ? "The planned follow-up was removed." : undefined,
      })
    })
  }

  return (
    <AppDropdown
      aria-label={`Change stage of ${row.name}. Now: ${shown.label}`}
      value={String(shown.id)}
      onChange={(id) => void move(Number(id))}
      disabled={pending}
      options={list.stages
        .filter((x) => x.isActive || x.id === row.stageId)
        .map((x) => ({ value: String(x.id), label: x.label, className: cn(OPTION_PILL, stagePill(x.label, x.category)) }))}
      className={cn(
        ABOVE,
        THUMB,
        QUIET,
        "h-9 w-auto max-w-full gap-1 rounded-md border-transparent px-2.5 text-xs font-medium shadow-none sm:h-7 sm:text-xs",
        stagePill(shown.label, shown.category),
      )}
    />
  )
}

/** One row: the same cells in the same places for every type. `contact`, `before` and `after` the stage are the type's own. */
export function LeadItem<R extends LeadRow, S extends { team: string[] }>({
  list,
  row,
  canEdit,
  grid,
  subtitle,
  contact,
  before,
  after,
  actions,
  editLabel = "Edit",
  archivable = false,
  next,
}: {
  list: LeadListState<R, S>
  row: R
  canEdit: boolean
  grid: string
  subtitle: string
  contact: React.ReactNode
  before?: React.ReactNode
  after?: React.ReactNode
  actions?: MenuAction[]
  editLabel?: string
  /** Offer Archive and Delete in the row menu, to those who may archive. */
  archivable?: boolean
  /** The one thing to do now, in place of the plain follow-up date. A follow-up opens its dialog by itself. */
  next?: { step: RowStep; run: () => void }
}) {
  const finished = isFinished(row.stageCategory)
  const found = foundIn(list.query.search, [["Email", row.phone && "email" in row ? (row.email as string | null) : null], ["CRM ID", row.externalId]])
  const due = list.isDue(row)
  const plan = () => list.setQuick({ kind: "follow-up", row })
  const canPlan = canEdit && !finished
  const followUp = (
    <>
      <CalendarClockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className={cn(due && "font-medium text-destructive", !row.nextFollowUp && canPlan && "text-primary")}>
        {!row.nextFollowUp ? (canPlan ? "Plan" : "—") : row.nextFollowUp === list.today ? "Today" : formatDate(row.nextFollowUp)}
      </span>
    </>
  )
  const menu: MenuAction[] = [
    ["View details", EyeIcon, () => list.open(row)],
    ["View history", FileTextIcon, () => list.open(row, { tab: "history" })],
  ]
  if (canEdit) {
    menu.push([editLabel, PencilIcon, () => list.open(row, { edit: "name" })])
    menu.push(["Change stage", RouteIcon, () => list.setQuick({ kind: "stage", row })])
    if (!finished || list.type !== "candidate")
      menu.push([finished ? "Add note" : row.nextFollowUp ? "Follow-up" : "Plan follow-up", CalendarPlusIcon, plan])
  }
  menu.push(...(actions ?? []))
  async function remove(ask: typeof askAndArchive | typeof askAndDelete) {
    if (!(await ask({ type: list.type, id: row.id, name: row.name }))) return
    list.refresh()
    list.profile.onArchived(row.id)
  }
  if (archivable && list.canArchive) {
    const { one } = LEAD_WORDS[list.type]
    menu.push([`Archive ${one}`, ArchiveIcon, () => void remove(askAndArchive), "danger"])
    menu.push([`Delete ${one}`, Trash2Icon, () => void remove(askAndDelete), "danger"])
  }
  return (
    <li
      className={cn(
        grid,
        // Narrow: name and menu, then the stage with the number to call. The name has two of the three columns, so nothing beside it can squeeze it.
        "group/row relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-4 text-sm transition-colors hover:bg-row-hover max-sm:rounded-xl max-sm:border max-sm:border-border max-sm:bg-card max-sm:p-3 max-sm:shadow-card sm:px-5 @4xl:py-3",
      )}
    >
      <div className="flex min-w-0 items-center gap-3 @max-4xl:col-span-2">
        <RecordAvatar name={row.name} />
        <div className="min-w-0">
          <Button
            className={cn(NAME_TAP, "block max-w-full cursor-pointer text-left font-medium [overflow-wrap:anywhere] outline-none max-sm:text-base after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset")}
            // Not for a finger: that may be the start of a scroll.
            onPointerDown={(e) => e.pointerType === "mouse" && list.prefetch(row.id)}
            onClick={() => list.open(row)}
          >
            <span className="line-clamp-2">{row.name}</span>
          </Button>
          <p className="truncate text-body-sm text-muted-foreground">{subtitle}</p>
          {found && <p className="text-body-sm text-muted-foreground [overflow-wrap:anywhere]">{found}</p>}
        </div>
      </div>

      <div className="min-w-0 empty:hidden @max-4xl:order-6 @max-4xl:col-span-2 @max-4xl:justify-self-end">{contact}</div>
      {before && <div className="min-w-0 @max-4xl:order-4 @max-4xl:col-span-full">{before}</div>}

      <div className="min-w-0 @max-4xl:order-5 @max-4xl:max-w-44">
        {canEdit ? <StageCell list={list} row={row} /> : <StageBadge label={row.stage} category={row.stageCategory} />}
      </div>
      {after && <div className="min-w-0 @max-4xl:order-7 @max-4xl:col-span-full">{after}</div>}

      {/* On a phone the record itself says who looks after it. */}
      <div className="flex min-w-0 items-center gap-1.5 @max-4xl:order-7 @max-4xl:col-span-full @max-xl:hidden">
        <UserRoundIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground @4xl:hidden" />
        {canEdit ? (
          <AssigneeCell list={list} row={row} />
        ) : (
          <>
            <span className="sr-only">Assigned to </span>
            <span className={cn("truncate", !row.assignedTo && "text-muted-foreground")}>{row.assignedTo || "Not assigned"}</span>
          </>
        )}
      </div>

      <div className={cn("min-w-0 @max-4xl:order-8 @max-4xl:col-span-full", next && (next.step.kind === "none" || !canEdit) && "@max-4xl:hidden")}>
        {next ? (
          <NextCell row={row} due={due} step={next.step} run={canEdit ? (next.step.kind === "follow-up" ? plan : next.run) : undefined} />
        ) : canPlan ? (
          <Button
            aria-label={row.nextFollowUp ? `Follow-up with ${row.name}` : `Plan a follow-up with ${row.name}`}
            onClick={plan}
            className={cn(
              ABOVE,
              LINK,
              "inline-flex max-w-full cursor-pointer items-center gap-2 text-left hover:text-primary @max-4xl:min-h-9",
            )}
          >
            {followUp}
          </Button>
        ) : (
          <span className="inline-flex items-center gap-2">{followUp}</span>
        )}
      </div>

      <div className={cn(ABOVE, "justify-self-end @max-4xl:order-2")}>
        <ActionMenu label={`Actions for ${row.name}`} actions={menu} />
      </div>
    </li>
  )
}
