/**
 * What the Vacancies page says about a vacancy: how far it is, who is in progress and the one thing to do next.
 * Pure: the page, the list and the tests share it.
 */
import { formatDate } from "@/lib/dates"
import type { Question } from "@/lib/recruitment/lead-view"
import { SUBMISSION_OUTCOME_LABEL, SUBMISSION_STAGE_LABEL, type SubmissionOutcome, type SubmissionStage } from "@/lib/domain"

/** What the job of a vacancy is called in every form. */
export const VACANCY_TITLE_LABEL = "Job title"

/** Vacancies sent to the page at a time; "Show more" asks for the next ones (`?show=`). */
export const VACANCY_PAGE = 30

export const VACANCY_VIEWS = ["open", "needs", "closed", "all"] as const
export type VacancyView = (typeof VACANCY_VIEWS)[number]
export const VACANCY_VIEW_LABEL: Record<VacancyView, string> = {
  open: "Open",
  needs: "Needs candidates",
  closed: "Closed",
  all: "All",
}

/** A candidate whose CV was shared for a vacancy. */
export type VacancyCandidate = {
  id: string
  candidateLeadId: string
  candidateName: string
  sharedDate: string
  interviewStage: string
  interviewDate: string | null
  outcome: string
  notes: string | null
  updatedAt: string
}

/** The four steps to a filled position; "out" = not selected or withdrawn. */
export type CandidateStep = "shared" | "interview" | "selected" | "joined" | "out"
export const CANDIDATE_STEPS = ["shared", "interview", "selected", "joined"] as const
export const CANDIDATE_STEP_LABEL: Record<(typeof CANDIDATE_STEPS)[number], string> = {
  shared: "CV shared",
  interview: "Interview",
  selected: "Selected",
  joined: "Joined",
}

type Progress = Pick<VacancyCandidate, "interviewStage" | "outcome">

export function candidateStep({ interviewStage, outcome }: Progress): CandidateStep {
  if (outcome === "rejected" || outcome === "withdrawn") return "out"
  if (outcome === "joined" || outcome === "selected") return outcome
  return interviewStage === "cv_shared" || interviewStage === "screening" ? "shared" : "interview"
}

/** How far a candidate got, also when it ended there: someone rejected after an interview was at the interview. */
export const reachedStep = (c: Progress) =>
  candidateStep(candidateStep(c) === "out" ? { ...c, outcome: "pending" } : c) as Exclude<CandidateStep, "out">

/** Joined counts in the reports, so it is only reached from Selected, on the job it is for. */
export const JOIN_AFTER_SELECTED = "Joined comes after Selected."
export const skipsSelected = (from: Progress, to: Progress) =>
  candidateStep(to) === "joined" && !["selected", "joined"].includes(candidateStep(from))

/** Out of Joined again: the server saves it only when it was confirmed. */
export const isBigMove = (from: Progress, to: Progress) => candidateStep(from) === "joined" && candidateStep(to) !== "joined"

/** What to ask before a move into or out of Joined, which the reports count. */
export function joinedQuestion(name: string, from: Progress, to: Progress): Question | null {
  if (isBigMove(from, to))
    return {
      title: `Move ${name} out of Joined?`,
      description: `They are marked as joined now and will be at “${candidateStatus(to)}”. They no longer count as joined in the reports. The history stays.`,
      confirmLabel: "Yes, move",
    }
  if (candidateStep(to) !== "joined" || candidateStep(from) === "joined") return null
  return {
    title: `Did ${name} join?`,
    description: "They count as joined from today in the weekly and monthly reports.",
    confirmLabel: "Yes, joined",
  }
}

/** Where one candidate is, in the words used everywhere else: the result once there is one, else the interview stage. */
export const candidateStatus = ({ interviewStage, outcome }: Progress) =>
  outcome === "pending"
    ? (SUBMISSION_STAGE_LABEL[interviewStage as SubmissionStage] ?? interviewStage)
    : (SUBMISSION_OUTCOME_LABEL[outcome as SubmissionOutcome] ?? outcome)

export type StepCounts = Record<CandidateStep, number>
export function stepCounts(candidates: readonly Progress[]): StepCounts {
  const counts: StepCounts = { shared: 0, interview: 0, selected: 0, joined: 0, out: 0 }
  for (const c of candidates) counts[candidateStep(c)]++
  return counts
}
/** Candidates who can still end up in the job. */
export const inProgress = (c: StepCounts) => c.shared + c.interview + c.selected

export type VacancyState = "needs" | "shared" | "interview" | "selected" | "filled" | "closed"
export const VACANCY_STATE_LABEL: Record<VacancyState, string> = {
  needs: "Needs candidates",
  shared: "CVs shared",
  interview: "Interviewing",
  selected: "Candidate selected",
  filled: "Filled",
  closed: "Closed",
}

type Role = { status: string; positions: number }

export function vacancyState({ status, positions }: Role, counts: StepCounts): VacancyState {
  if (status !== "open") return "closed"
  if (counts.joined >= positions) return "filled"
  return counts.selected ? "selected" : counts.interview ? "interview" : counts.shared ? "shared" : "needs"
}

export const inView = (view: VacancyView, state: VacancyState) => view === "all" || (view === "open" ? state !== "closed" : view === state)

/** What is due with one candidate. A lower rank is more urgent; `about` is the same thing said before a name. */
type Todo = { rank: number; text: string; about: string; waiting?: boolean }
export function candidateTodo(c: Progress & Pick<VacancyCandidate, "interviewDate">, today: string): Todo | null {
  const step = candidateStep(c)
  if (step === "selected") return { rank: 2, text: "Confirm joining", about: "Confirm joining of" }
  if (step === "shared") return { rank: 5, text: "Ask for feedback", about: "Ask for feedback on" }
  if (step !== "interview") return null
  if (c.interviewStage !== "interview_scheduled") return { rank: 4, text: "Ask for a decision", about: "Ask for a decision on" }
  if (!c.interviewDate) return { rank: 3, text: "Add interview date", about: "Add the interview date for" }
  if (c.interviewDate < today) return { rank: 0, text: "Add interview result", about: "Add the interview result for" }
  if (c.interviewDate === today) return { rank: 1, text: "Interview today", about: "Interview today:" }
  return { rank: 6, text: `Interview on ${formatDate(c.interviewDate)}`, about: "Interview with", waiting: true }
}

/** Where a press of a card's main button takes the candidate. */
export const STEP_AFTER: Partial<Record<CandidateStep, CandidateStep>> = { shared: "interview", interview: "selected", selected: "joined" }

/** What is saved when a candidate is moved to a step. A finer stage or "shortlisted" that already belongs to the step is kept. */
export function progressAt(now: Progress, to: CandidateStep | "withdrawn"): Progress {
  if (to === "out") return { interviewStage: now.interviewStage, outcome: "rejected" }
  if (to === "withdrawn" || to === "selected" || to === "joined") return { interviewStage: now.interviewStage, outcome: to }
  const outcome = now.outcome === "shortlisted" ? "shortlisted" : "pending"
  if (candidateStep({ ...now, outcome }) === to) return { interviewStage: now.interviewStage, outcome }
  return { interviewStage: to === "shared" ? "cv_shared" : "interview_scheduled", outcome }
}

export type NextStep = {
  /** share = share a CV, update = record what happened with a candidate, close = close the vacancy. */
  kind: "share" | "update" | "close" | "none"
  text: string
  /** Nothing to do today, only something to wait for. */
  waiting?: boolean
}

/** The one thing that moves this vacancy forward, most urgent first. */
export function nextStep(vacancy: Role, candidates: readonly VacancyCandidate[], today: string): NextStep {
  const state = vacancyState(vacancy, stepCounts(candidates))
  if (state === "closed") return { kind: "none", text: "Nothing to do" }
  if (state === "filled") return { kind: "close", text: "All positions filled. Close it" }
  const due = candidates
    .flatMap((c) => {
      const todo = candidateTodo(c, today)
      return todo ? [{ c, todo }] : []
    })
    .sort((a, b) => a.todo.rank - b.todo.rank || (a.c.interviewDate ?? "").localeCompare(b.c.interviewDate ?? ""))
  if (!due.length) return { kind: "share", text: candidates.length ? "Share another CV" : "Share the first CV" }
  const { c, todo } = due[0]
  if (todo.waiting) return { kind: "update", text: `${todo.about} ${c.candidateName} on ${formatDate(c.interviewDate)}`, waiting: true }
  const same = due.filter((x) => x.todo.rank === todo.rank).length
  return { kind: "update", text: `${todo.about} ${same === 1 ? c.candidateName : `${same} candidates`}` }
}

/** The page's rows with the candidates saved on this screen on top, until the page itself has caught up. */
export function mergeCandidates(served: readonly VacancyCandidate[], saved: readonly VacancyCandidate[]): VacancyCandidate[] {
  const newer = (c: VacancyCandidate) => saved.find((x) => x.id === c.id && x.updatedAt > c.updatedAt) ?? c
  return [...saved.filter((x) => !served.some((c) => c.id === x.id)), ...served.map(newer)]
}
export const candidatesBehind = (served: readonly VacancyCandidate[], saved: readonly VacancyCandidate[]) =>
  saved.some((x) => !served.some((c) => c.id === x.id && c.updatedAt >= x.updatedAt))
