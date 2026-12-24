/**
 * What the Vacancies page says about a vacancy: how far it is, who is in progress and the one thing to do next.
 * Pure: the page, the list and the tests share it.
 */
import { formatDate } from "@/lib/dates"
import { SUBMISSION_OUTCOME_LABEL, SUBMISSION_STAGE_LABEL, type SubmissionOutcome, type SubmissionStage } from "@/lib/domain"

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

export type VacancySuggestion = {
  candidateId: string
  name: string
  jobRole: string | null
  location: string | null
  score: number
  reasons: string[]
}

/** The four steps to a filled position; "out" = rejected or withdrawn. */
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

export const inView = (view: VacancyView, state: VacancyState) =>
  view === "all" || (view === "open" ? state !== "closed" : view === state)

export type NextStep = {
  /** share = share a CV, update = record what happened with a candidate, close = close the vacancy. */
  kind: "share" | "update" | "close" | "none"
  text: string
  /** The candidates it is about. */
  about?: VacancyCandidate[]
  /** Nothing to do today, only something to wait for. */
  waiting?: boolean
}

const who = (list: readonly VacancyCandidate[]) => (list.length === 1 ? list[0].candidateName : `${list.length} candidates`)

/** The one thing that moves this vacancy forward, most urgent first. */
export function nextStep(vacancy: Role, candidates: readonly VacancyCandidate[], today: string): NextStep {
  const counts = stepCounts(candidates)
  const state = vacancyState(vacancy, counts)
  if (state === "closed") return { kind: "none", text: "Nothing to do" }
  if (state === "filled") return { kind: "close", text: "All positions filled. Close it" }
  const at = (step: CandidateStep) => candidates.filter((c) => candidateStep(c) === step)
  const booked = at("interview").filter((c) => c.interviewStage === "interview_scheduled")

  const update = (about: VacancyCandidate[], text: string): NextStep => ({ kind: "update", text: `${text} ${who(about)}`, about })

  const past = booked.filter((c) => c.interviewDate && c.interviewDate < today)
  if (past.length) return update(past, "Add the interview result for")
  const now = booked.filter((c) => c.interviewDate === today)
  if (now.length) return update(now, "Interview today:")
  if (counts.selected) return update(at("selected"), "Confirm joining of")
  const undated = booked.filter((c) => !c.interviewDate)
  if (undated.length) return update(undated, "Add the interview date for")
  const met = at("interview").filter((c) => c.interviewStage !== "interview_scheduled")
  if (met.length) return update(met, "Ask for a decision on")
  if (counts.shared) return update(at("shared"), "Ask for feedback on")
  if (booked.length) {
    const first = [...booked].sort((x, y) => x.interviewDate!.localeCompare(y.interviewDate!))[0]
    return { kind: "update", text: `Interview with ${first.candidateName} on ${formatDate(first.interviewDate)}`, about: [first], waiting: true }
  }
  return { kind: "share", text: candidates.length ? "Share another CV" : "Share the first CV" }
}

/** The page's rows with the candidates saved on this screen on top, until the page itself has caught up. */
export function mergeCandidates(served: readonly VacancyCandidate[], saved: readonly VacancyCandidate[]): VacancyCandidate[] {
  const newer = (c: VacancyCandidate) => saved.find((x) => x.id === c.id && x.updatedAt > c.updatedAt) ?? c
  return [...saved.filter((x) => !served.some((c) => c.id === x.id)), ...served.map(newer)]
}
export const candidatesBehind = (served: readonly VacancyCandidate[], saved: readonly VacancyCandidate[]) =>
  saved.some((x) => !served.some((c) => c.id === x.id && c.updatedAt >= x.updatedAt))
