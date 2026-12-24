import { describe, expect, it } from "vitest"
import {
  candidatesBehind,
  candidateStatus,
  candidateStep,
  inView,
  mergeCandidates,
  nextStep,
  stepCounts,
  vacancyState,
  type VacancyCandidate,
} from "@/lib/recruitment/vacancy-view"

const TODAY = "2026-12-25"
let n = 0
const candidate = (name: string, patch: Partial<VacancyCandidate> = {}): VacancyCandidate => ({
  id: `s${++n}`,
  candidateLeadId: `c${n}`,
  candidateName: name,
  sharedDate: "2026-12-20",
  interviewStage: "cv_shared",
  interviewDate: null,
  outcome: "pending",
  notes: null,
  updatedAt: "2026-12-20T10:00:00.000Z",
  ...patch,
})
const role = { status: "open", positions: 2 }
const booked = (name: string, interviewDate: string | null) => candidate(name, { interviewStage: "interview_scheduled", interviewDate })

describe("where a candidate and a vacancy are", () => {
  it("a result wins over the interview stage", () => {
    expect(candidateStep({ interviewStage: "screening", outcome: "shortlisted" })).toBe("shared")
    expect(candidateStep({ interviewStage: "final_round", outcome: "pending" })).toBe("interview")
    expect(candidateStep({ interviewStage: "cv_shared", outcome: "joined" })).toBe("joined")
    expect(candidateStep({ interviewStage: "interviewed", outcome: "withdrawn" })).toBe("out")
    expect(candidateStatus({ interviewStage: "interviewed", outcome: "pending" })).toBe("Interviewed")
    expect(candidateStatus({ interviewStage: "interviewed", outcome: "rejected" })).toBe("Rejected")
  })

  it("the furthest candidate decides the status, and rejected candidates leave it needing candidates again", () => {
    const state = (...c: VacancyCandidate[]) => vacancyState(role, stepCounts(c))
    const joined = () => candidate("J", { outcome: "joined" })
    expect(state()).toBe("needs")
    expect(state(candidate("A", { outcome: "rejected" }))).toBe("needs")
    expect(state(candidate("A"))).toBe("shared")
    expect(state(candidate("A"), booked("B", null))).toBe("interview")
    expect(state(booked("B", null), candidate("C", { outcome: "selected" }))).toBe("selected")
    expect(state(joined())).toBe("needs")
    expect(state(joined(), joined())).toBe("filled")
    expect(vacancyState({ ...role, status: "closed" }, stepCounts([candidate("A")]))).toBe("closed")
  })

  it("a filled vacancy stays under Open until it is closed", () => {
    expect(inView("open", "filled")).toBe(true)
    expect(inView("open", "closed")).toBe(false)
    expect(inView("needs", "needs")).toBe(true)
    expect(inView("needs", "shared")).toBe(false)
    expect(inView("all", "closed")).toBe(true)
  })
})

describe("the next step", () => {
  const next = (...c: VacancyCandidate[]) => nextStep(role, c, TODAY)
  it("follows a vacancy from the first CV to closing it", () => {
    expect(next()).toMatchObject({ kind: "share", text: "Share the first CV" })
    expect(next(candidate("A", { outcome: "rejected" }))).toMatchObject({ kind: "share", text: "Share another CV" })
    expect(next(candidate("Asha"))).toMatchObject({ kind: "update", text: "Ask for feedback on Asha" })
    expect(next(candidate("A"), candidate("B")).text).toBe("Ask for feedback on 2 candidates")
    expect(next(booked("Asha", null)).text).toBe("Add the interview date for Asha")
    expect(next(candidate("Asha", { interviewStage: "interviewed" })).text).toBe("Ask for a decision on Asha")
    expect(next(candidate("Asha", { outcome: "selected" })).text).toBe("Confirm joining of Asha")
    expect(next(candidate("A", { outcome: "joined" }), candidate("B", { outcome: "joined" })).kind).toBe("close")
    expect(nextStep({ ...role, status: "closed" }, [], TODAY).kind).toBe("none")
  })

  it("puts interviews by date: past ones need a result, today's come first, later ones only wait", () => {
    const [past, now, later] = [booked("Past", "2026-12-24"), booked("Now", TODAY), booked("Later", "2026-12-28")]
    expect(next(later, now, past)).toMatchObject({ text: "Add the interview result for Past", about: [past] })
    expect(next(later, now).text).toBe("Interview today: Now")
    expect(next(later)).toMatchObject({ waiting: true, about: [later] })
    expect(next(later).text).toMatch(/^Interview with Later on /)
    // Something that can be done today comes before waiting.
    expect(next(later, candidate("Asha")).text).toBe("Ask for feedback on Asha")
  })
})

describe("candidates saved on this screen", () => {
  it("show until the page has the same or a later version", () => {
    const old = candidate("Asha")
    const changed = { ...old, outcome: "selected", updatedAt: "2026-12-25T10:00:00.000Z" }
    const added = candidate("Binu")
    expect(mergeCandidates([old], [changed, added]).map((c) => [c.candidateName, c.outcome])).toEqual([
      ["Binu", "pending"],
      ["Asha", "selected"],
    ])
    expect(candidatesBehind([old], [changed])).toBe(true)
    expect(candidatesBehind([changed], [changed])).toBe(false)
    const later = { ...changed, outcome: "joined", updatedAt: "2026-12-25T11:00:00.000Z" }
    expect(mergeCandidates([later], [changed])).toEqual([later])
    expect(candidatesBehind([], [added])).toBe(true)
  })
})
