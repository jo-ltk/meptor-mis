import { describe, expect, it } from "vitest"
import { candidateNext, employerNext, mostUrgent, type LiveShare } from "@/lib/recruitment/next-step"

const TODAY = "2026-12-25"
const share = (patch: Partial<LiveShare> = {}): LiveShare => ({
  interviewStage: "cv_shared",
  interviewDate: null,
  outcome: "pending",
  ...patch,
})
const row = (patch = {}) => ({ stageCategory: "open", nextFollowUp: null as string | null, ...patch })

describe("the next step on a row", () => {
  it("a candidate: a due follow-up, then the job in progress, then finding a job", () => {
    const next = (patch = {}, due = false) => candidateNext(row(patch), due, TODAY)
    expect(next()).toEqual({ kind: "jobs", text: "Find a job" })
    expect(next({ share: share() })).toMatchObject({ kind: "jobs", text: "Ask for feedback" })
    expect(next({ nextFollowUp: TODAY, share: share() }, true)).toEqual({ kind: "follow-up", text: "Follow up today" })
    expect(next({ nextFollowUp: "2026-12-20" }, true)).toEqual({ kind: "follow-up", text: "Follow up", note: "Was due 20/12/2026" })
    expect(next({ nextFollowUp: "2026-12-29" })).toMatchObject({ kind: "follow-up", waiting: true })
    expect(next({ share: share({ interviewStage: "interview_scheduled", interviewDate: "2026-12-29" }) })).toMatchObject({
      kind: "jobs",
      waiting: true,
    })
    expect(next({ stageCategory: "won", share: share() }).kind).toBe("none")
    expect(next({ stageCategory: "on_hold" })).toEqual({ kind: "follow-up", text: "Plan a follow-up" })
  })

  it("an employer: a due follow-up, then a vacancy, then candidates for it", () => {
    const next = (patch = {}, due = false, withVacancies = true) =>
      employerNext({ ...row(), openVacancies: 0, ...patch }, due, TODAY, withVacancies)
    expect(next()).toEqual({ kind: "add-vacancy", text: "Add vacancy" })
    expect(next({ openVacancies: 2 })).toEqual({ kind: "jobs", text: "Find candidates" })
    expect(next({ openVacancies: 2, nextFollowUp: "2026-12-29" })).toMatchObject({ kind: "follow-up", waiting: true })
    expect(next({ nextFollowUp: TODAY }, true).kind).toBe("follow-up")
    expect(next({}, false, false)).toEqual({ kind: "follow-up", text: "Plan a follow-up" })
    expect(next({ stageCategory: "lost" }).kind).toBe("none")
  })

  it("of several shared CVs the most urgent one counts", () => {
    const late = share({ interviewStage: "interview_scheduled", interviewDate: "2026-12-20" })
    expect(mostUrgent([share(), late, share({ outcome: "selected" })], TODAY)).toBe(late)
    expect(mostUrgent([], TODAY)).toBeNull()
  })
})
