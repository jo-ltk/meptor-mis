"use client"

import { useId, useState } from "react"
import { HoverLink as Link } from "@/components/hover-link"
import { Button } from "@ui-sdk/react/button"
import { createParts } from "@ui-sdk/react/primitive"
import { ArrowRightIcon, CalendarPlusIcon, CheckIcon, EyeIcon, UserRoundIcon, UserRoundXIcon, UndoIcon, Trash2Icon } from "lucide-react"
import { ActionMenu, type MenuAction } from "@/components/records/action-menu"
import { RecordAvatar } from "@/components/records/record-parts"
import { PHASE, PhaseIcon, STEP_PHASE } from "@/components/sdk/stage-badge"
import { buttonVariants } from "@/components/ui/button"
import { formatDate } from "@/lib/dates"
import {
  CANDIDATE_STEP_LABEL,
  CANDIDATE_STEPS,
  candidateStatus,
  candidateStep,
  candidateTodo,
  progressAt,
  STEP_AFTER,
  type CandidateStep,
  type VacancyCandidate,
} from "@/lib/recruitment/vacancy-view"
import { cn } from "@/lib/utils"
import { board } from "./board"
import { SearchBox, SharedOn, useCandidateSearch, type Match } from "./candidate-search"
import { ShareDetails } from "./share-details"
import { useShares, type Shares } from "./use-shares"

const { Root, Column, Card } = createParts(board, { root: "div", column: "ul", card: "div" })

type ColumnKey = "match" | CandidateStep
const NAMES: Record<ColumnKey, string> = { match: "Good matches", ...CANDIDATE_STEP_LABEL, out: "Not going ahead" }
const EMPTY: Record<CandidateStep, string> = {
  shared: "Share a CV to start",
  interview: "No interviews yet",
  selected: "Nobody selected yet",
  joined: "Nobody joined yet",
  out: "",
}
const LINK =
  "rounded-sm font-medium [overflow-wrap:anywhere] outline-none hover:text-primary hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"
export const candidateHref = (id: string) => `/dashboard/candidates?scope=all&lead=${id}`

export type BoardJob = { id: string; title: string; employerLeadId: string; employerName: string; requirements: string }

/** What the "⋯" of a shared CV offers besides its next step. */
export function shareActions(share: VacancyCandidate, shares: Shares, onDetails: () => void): MenuAction[] {
  const step = candidateStep(share)
  const back: CandidateStep | undefined = step === "out" ? "shared" : CANDIDATE_STEPS[CANDIDATE_STEPS.indexOf(step) - 1]
  return [
    ["Interview date, note, details", CalendarPlusIcon, onDetails],
    ...(back ? [[`Back to ${CANDIDATE_STEP_LABEL[back as "shared"]}`, UndoIcon, () => void shares.move(share, back)] as MenuAction] : []),
    ...(step === "out"
      ? []
      : ([
          ["Not selected", UserRoundXIcon, () => void shares.move(share, "out")],
          ["Candidate withdrew", UserRoundXIcon, () => void shares.move(share, "withdrawn")],
        ] as MenuAction[])),
    ...(step === "shared" ? [["Undo share", Trash2Icon, () => void shares.undo(share), "danger"] as MenuAction] : []),
  ]
}

/** The one press that takes a shared CV further. */
export function NextButton({ share, shares, className }: { share: VacancyCandidate; shares: Shares; className?: string }) {
  const to = STEP_AFTER[candidateStep(share)]
  if (!to) return null
  const label = CANDIDATE_STEP_LABEL[to as "interview"]
  return (
    <Button
      aria-label={`Move ${share.candidateName} to ${label}`}
      disabled={shares.busy.has(share.id)}
      className={cn(buttonVariants({ size: "sm", variant: "outline" }), className)}
      onClick={() => void shares.move(share, to)}
    >
      {to === "joined" ? <CheckIcon /> : <ArrowRightIcon />}
      {label}
    </Button>
  )
}

/** One vacancy from the first match to the last joiner. Drag a card to its next step, or press the button on it. */
export function HiringBoard({
  job,
  candidates,
  today,
  isOpen,
  canEdit,
  onSaved,
  onRemoved,
}: {
  job: BoardJob
  candidates: VacancyCandidate[]
  today: string
  /** A closed vacancy keeps its candidates but takes no new ones. */
  isOpen: boolean
  canEdit: boolean
  onSaved: (share: VacancyCandidate) => void
  onRemoved?: (shareId: string) => void
}) {
  const help = useId()
  const matches = useCandidateSearch(job.employerLeadId, job.id, isOpen)
  const [sharedDate, setSharedDate] = useState(today)
  const [detailsId, setDetailsId] = useState<string | null>(null)
  // Where a card was put, until its save is answered. A refused save or a "no" takes it back.
  const [placed, setPlaced] = useState<Record<string, ColumnKey>>({})
  const shares = useShares(onSaved, onRemoved)

  const byCard = new Map(candidates.map((c) => [`s:${c.id}`, c]))
  /** As it is shown: a card that is being saved already says what its new column says. */
  const shown = (key: string, c: VacancyCandidate) => (placed[key] ? { ...c, ...progressAt(c, placed[key] as CandidateStep) } : c)
  const found = matches.found.filter((m) => !candidates.some((c) => c.candidateLeadId === m.id))
  // Kept while its save is on the way, even if another search is answered meanwhile.
  const [sending, setSending] = useState<Record<string, Match>>({})
  const people = new Map([...Object.values(sending), ...found].map((m) => [`c:${m.id}`, m]))
  const lists = Object.fromEntries((["match", ...CANDIDATE_STEPS, "out"] as const).map((k): [ColumnKey, string[]] => [k, []])) as Record<
    ColumnKey,
    string[]
  >
  for (const key of people.keys()) lists[placed[key] ?? "match"].push(key)
  for (const [key, c] of byCard) lists[candidateStep(shown(key, c))].push(key)

  async function put(card: string, to: ColumnKey) {
    const share = byCard.get(card)
    const person = people.get(card)
    if (to === "match" || card in placed || (!share && !person)) return
    setPlaced((p) => ({ ...p, [card]: to }))
    if (share) await shares.move(share, to)
    else if (person) {
      setSending((s) => ({ ...s, [person.id]: person }))
      await shares.share({ candidate: person, employerLeadId: job.employerLeadId, vacancyId: job.id, sharedDate, label: job.title })
      setSending(({ [person.id]: done, ...rest }) => (void done, rest))
    }
    setPlaced(({ [card]: done, ...rest }) => (void done, rest))
  }

  const details = candidates.find((c) => c.id === detailsId)
  const card = (key: string) => {
    const saved = byCard.get(key)
    const share = saved && shown(key, saved)
    const person = people.get(key)
    if (!share && !person) return null
    const waiting = key in placed
    return (
      <li key={key}>
        <Card
          value={key}
          role="group"
          tabIndex={canEdit ? 0 : undefined}
          aria-label={share?.candidateName ?? person!.name}
          aria-describedby={canEdit ? help : undefined}
          aria-busy={waiting || undefined}
          className={cn(
            "rounded-lg border border-border bg-card p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/45",
            "data-moving:border-primary data-dragging:opacity-40 data-drag-preview:rotate-2 data-drag-preview:shadow-pop motion-reduce:data-drag-preview:rotate-0",
            canEdit && "lg:cursor-grab",
            share && PHASE[STEP_PHASE[candidateStep(share)]],
            waiting && "phase-land opacity-70",
          )}
        >
          {share ? (
            <ShareCard share={share} today={today} shares={shares} canEdit={canEdit} onDetails={() => setDetailsId(share.id)} />
          ) : (
            <MatchCard person={person!} saving={waiting} canEdit={canEdit} onShare={() => void put(key, "shared")} />
          )}
        </Card>
      </li>
    )
  }
  const column = (key: ColumnKey, label: React.ReactNode, className?: string) => (
    <Column
      value={key}
      aria-label={NAMES[key]}
      className={cn("grid min-h-14 flex-1 content-start gap-2 rounded-xl transition-colors data-over:bg-card", className)}
    >
      {({ cards }) => (cards.length ? cards.map(card) : <li className="px-1 py-3 text-caption text-muted-foreground">{label}</li>)}
    </Column>
  )

  return (
    <Root
      lists={lists}
      columnNames={NAMES}
      cardNames={Object.fromEntries([...byCard, ...people].map(([k, x]) => [k, "candidateName" in x ? x.candidateName : x.name]))}
      // Like the buttons on it, a card waits for its save: a second move meanwhile was dropped, and the card jumped back.
      accepts={(key, to) =>
        to !== "match" && !(key in placed) && !shares.busy.has(key.slice(2)) && (key.startsWith("s:") || (to === "shared" && isOpen))
      }
      readOnly={!canEdit}
      onListsChange={(_, { key, to }) => void put(key, to as ColumnKey)}
      className="grid gap-3"
    >
      <p id={help} className="sr-only">
        Press Space to pick this card up, the left and right arrow keys to choose a step, and Space again to drop it.
      </p>
      <div className={cn("grid gap-3", isOpen ? "lg:grid-cols-[minmax(0,1.25fr)_repeat(4,minmax(0,1fr))]" : "lg:grid-cols-4")}>
        {isOpen && (
          <section aria-label={NAMES.match} className="flex min-w-0 flex-col gap-2 rounded-2xl p-2 max-lg:p-0">
            <h3 className="px-1 text-label">{matches.search ? "Search results" : NAMES.match}</h3>
            <SearchBox label="Find a candidate" placeholder="Name, phone, position…" value={matches.text} onChange={matches.setText} />
            {canEdit && (
              <div className="px-1">
                <SharedOn date={sharedDate} today={today} onChange={setSharedDate} />
              </div>
            )}
            {column(
              "match",
              matches.query.isError ? (
                <>
                  The candidates could not be loaded.{" "}
                  <Button className={cn(LINK, "text-primary")} onClick={() => void matches.query.refetch()}>
                    Try again
                  </Button>
                </>
              ) : matches.waiting ? (
                <span role="status">Looking for candidates…</span>
              ) : matches.search ? (
                "Nobody found who is not on the board already. Try another name or number."
              ) : job.requirements ? (
                "Nobody else matches yet. New candidates are checked automatically. Search to pick someone yourself."
              ) : (
                "No match yet. Add what the employer is looking for, or search by name."
              ),
              "lg:max-h-[26rem] lg:overflow-y-auto lg:rounded-none lg:p-px",
            )}
          </section>
        )}
        {CANDIDATE_STEPS.map((step) => (
          <section
            key={step}
            aria-label={NAMES[step]}
            className={cn(PHASE[STEP_PHASE[step]], "flex min-w-0 flex-col gap-2 rounded-2xl bg-secondary/60 p-2")}
          >
            <h3 className="flex items-center gap-1.5 px-1 pt-1 text-label">
              <PhaseIcon phase={STEP_PHASE[step]} />
              {NAMES[step]}
              <span className="ms-auto font-normal text-muted-foreground tabular-nums">{lists[step].length}</span>
            </h3>
            {column(step, EMPTY[step])}
          </section>
        ))}
      </div>
      <section aria-label={NAMES.out} className="rounded-2xl bg-secondary/60 p-2">
        <h3 className="flex items-center gap-1.5 px-1 pb-1 text-label text-muted-foreground">
          <PhaseIcon phase="stopped" />
          {NAMES.out}
        </h3>
        {column(
          "out",
          canEdit ? "Not selected, or withdrew. Drop a card here, or use its ⋯ menu." : "Nobody",
          "min-h-8 sm:grid-cols-2 lg:grid-cols-4",
        )}
      </section>
      {details && (
        <ShareDetails share={details} title={`${job.title} at ${job.employerName}`} shares={shares} onClose={() => setDetailsId(null)} />
      )}
    </Root>
  )
}

function MatchCard({ person, saving, canEdit, onShare }: { person: Match; saving: boolean; canEdit: boolean; onShare: () => void }) {
  return (
    <>
      <div className="flex items-start gap-2.5">
        <RecordAvatar name={person.name} size="sm" />
        <div className="min-w-0 flex-1">
          <Link href={candidateHref(person.id)} draggable={false} className={LINK}>
            {person.name}
          </Link>
          <p className="mt-0.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">
            {[person.jobRole, person.location].filter(Boolean).join(" · ") || "No position added"}
          </p>
        </div>
      </div>
      {person.reasons.length > 0 && <p className="mt-1 text-caption text-primary [overflow-wrap:anywhere]">{person.reasons.join(" · ")}</p>}
      {person.stageCategory !== "open" && <p className="mt-1 text-caption text-muted-foreground">Now: {person.stage}</p>}
      {canEdit && (
        <Button
          aria-label={`Share the CV of ${person.name}`}
          disabled={saving}
          className={cn(buttonVariants({ size: "sm", variant: "outline" }), "mt-2.5 w-full")}
          onClick={onShare}
        >
          {saving ? "Saving…" : "Share CV"}
        </Button>
      )}
    </>
  )
}

function ShareCard({
  share,
  today,
  shares,
  canEdit,
  onDetails,
}: {
  share: VacancyCandidate
  today: string
  shares: Shares
  canEdit: boolean
  onDetails: () => void
}) {
  const step = candidateStep(share)
  const todo = candidateTodo(share, today)
  // The column already says the plain cases.
  const status = share.outcome === "shortlisted" || step === "out" || !["cv_shared", "interview_scheduled"].includes(share.interviewStage)
  return (
    <>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <Link href={candidateHref(share.candidateLeadId)} draggable={false} className={LINK}>
            {share.candidateName}
          </Link>
          <p className="mt-0.5 text-caption text-muted-foreground">
            {[status && candidateStatus(share), `CV shared ${formatDate(share.sharedDate)}`].filter(Boolean).join(" · ")}
          </p>
          {share.interviewDate && step !== "shared" && !todo?.waiting && (
            <p className="text-caption text-muted-foreground">Interview {formatDate(share.interviewDate)}</p>
          )}
        </div>
        <ActionMenu
          label={`More for ${share.candidateName}`}
          className="-mt-1 -mr-1.5"
          actions={[
            ...(canEdit ? shareActions(share, shares, onDetails) : ([] as MenuAction[])),
            [canEdit ? "Open candidate" : "View candidate", canEdit ? UserRoundIcon : EyeIcon, candidateHref(share.candidateLeadId)],
          ]}
        />
      </div>
      {todo && todo.text !== "Confirm joining" && (
        <p className={cn("mt-1 text-caption", todo.rank <= 1 ? "font-medium text-warning" : "text-primary")}>
          {canEdit && todo.rank === 3 ? (
            <Button className={LINK} onClick={onDetails}>
              {todo.text}
            </Button>
          ) : (
            todo.text
          )}
        </p>
      )}
      {share.notes && <p className="mt-1 line-clamp-2 text-caption text-muted-foreground [overflow-wrap:anywhere]">{share.notes}</p>}
      {canEdit && <NextButton share={share} shares={shares} className="mt-2.5 w-full" />}
    </>
  )
}
