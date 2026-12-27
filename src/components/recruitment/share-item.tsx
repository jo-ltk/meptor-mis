"use client"

import Link from "next/link"
import { ActionMenu, type MenuAction } from "@/components/records/action-menu"
import { PHASE, PhaseBadge, STEP_PHASE } from "@/components/sdk/stage-badge"
import { Badge } from "@/components/ui/badge"
import { formatDate } from "@/lib/dates"
import {
  CANDIDATE_STEP_LABEL,
  CANDIDATE_STEPS,
  candidateStatus,
  candidateStep,
  candidateTodo,
  type VacancyCandidate,
} from "@/lib/recruitment/vacancy-view"
import { cn } from "@/lib/utils"
import { NextButton, shareActions } from "./hiring-board"
import type { Shares } from "./use-shares"

/** One shared CV outside a board: how far it is, and its next step. */
export function ShareItem({
  share,
  title,
  href,
  sub,
  archived,
  today,
  shares,
  canEdit,
  onDetails,
  more = [],
}: {
  share: VacancyCandidate
  title: string
  href?: string
  sub?: string | null
  /** Which side of it is archived: it is then kept to look at only. */
  archived?: "candidate" | "employer" | null
  today: string
  shares: Shares
  canEdit: boolean
  onDetails: () => void
  more?: MenuAction[]
}) {
  const step = candidateStep(share)
  const editable = canEdit && !archived
  const todo = candidateTodo(share, today)
  const reached = step === "out" ? -1 : CANDIDATE_STEPS.indexOf(step)
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {href ? (
            <Link
              href={href}
              className="rounded-sm font-medium [overflow-wrap:anywhere] outline-none hover:text-primary hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"
            >
              {title}
            </Link>
          ) : (
            <span className="font-medium [overflow-wrap:anywhere]">{title}</span>
          )}
          <PhaseBadge phase={STEP_PHASE[step]}>{candidateStatus(share)}</PhaseBadge>
          {archived && <Badge variant="outline">Archived {archived}</Badge>}
        </p>
        <p className="mt-0.5 text-caption text-muted-foreground [overflow-wrap:anywhere]">
          {[
            sub,
            `CV shared ${formatDate(share.sharedDate)}`,
            share.interviewDate && step !== "shared" && `Interview ${formatDate(share.interviewDate)}`,
            share.notes,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {reached >= 0 && (
          <ol aria-label="Progress" className={cn(PHASE[STEP_PHASE[step]], "mt-2 grid max-w-sm grid-cols-4 gap-1")}>
            {CANDIDATE_STEPS.map((x, i) => (
              <li
                key={x}
                aria-current={i === reached ? "step" : undefined}
                className="text-xs text-muted-foreground aria-[current=step]:font-medium aria-[current=step]:text-(color:--phase)"
              >
                <span aria-hidden className={cn("mb-1 block h-1 rounded-full", i <= reached ? "bg-(--phase)" : "bg-muted")} />
                {CANDIDATE_STEP_LABEL[x]}
              </li>
            ))}
          </ol>
        )}
      </div>
      {editable && todo && (
        <p className={cn("text-caption", todo.rank <= 1 ? "font-medium text-warning" : "text-muted-foreground")}>{todo.text}</p>
      )}
      <div className="flex items-center gap-1">
        {editable && <NextButton share={share} shares={shares} />}
        <ActionMenu label={`More for ${title}`} actions={[...(editable ? shareActions(share, shares, onDetails) : []), ...more]} />
      </div>
    </li>
  )
}
