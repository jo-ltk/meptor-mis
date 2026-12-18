import { describe, expect, it } from "vitest"
import {
  matchScore,
  skillsTextFromExtra,
  suggestedCandidates,
  suggestedVacancies,
  vacancyInputSchema,
  submissionInputSchema,
} from "@/lib/recruitment/model"

const nurse = { id: "c1", name: "Anu", jobRole: "Staff Nurse", location: "Kochi", skillsText: "ICU ventilator Malayalam" }
const vacancy = { id: "v1", title: "Staff Nurse", location: "Kochi", requirements: "BSc Nursing, ICU experience", status: "open" }

describe("suitable vacancy matching", () => {
  it("scores role, skills and location, with plain reasons", () => {
    const r = matchScore(nurse, vacancy)
    expect(r.score).toBeGreaterThanOrEqual(70)
    expect(r.reasons.join(" ")).toContain("Role matches")
    expect(r.reasons.join(" ")).toContain("Same location: Kochi")
  })

  it("never suggests closed vacancies or unrelated roles", () => {
    expect(matchScore(nurse, { ...vacancy, status: "closed" }).score).toBe(0)
    expect(matchScore(nurse, { id: "v2", title: "Accountant", location: "Delhi", requirements: "Tally GST", status: "open" }).score).toBe(0)
    expect(matchScore({ id: "c2", name: "No Role" }, vacancy).score).toBe(0)
  })

  it("partial role match scores below a full role match", () => {
    const full = matchScore(nurse, vacancy).score
    const partial = matchScore(nurse, { ...vacancy, title: "Nurse", requirements: "", location: "Calicut" }).score
    expect(partial).toBeGreaterThan(0)
    expect(partial).toBeLessThan(full)
  })

  it("suggested vacancies are best-first and exclude ones already submitted to", () => {
    const rows = suggestedVacancies(
      nurse,
      [vacancy, { id: "v3", title: "Nurse", location: null, requirements: null, status: "open" }],
      new Set(["v1"]),
    )
    expect(rows.map((x) => x.vacancy.id)).toEqual(["v3"])
  })

  it("suggested candidates for a vacancy exclude candidates already submitted", () => {
    const rows = suggestedCandidates(vacancy, [nurse, { id: "c3", name: "Biju", jobRole: "Nurse", location: "Kochi" }], new Set(["c1"]))
    expect(rows.map((x) => x.candidate.id)).toEqual(["c3"])
    expect(rows[0].score).toBeGreaterThan(0)
  })

  it("reads skills only from skill-like imported columns", () => {
    expect(skillsTextFromExtra({ Skills: "ICU, ventilator", "Phone 2": "999", Qualification: "BSc Nursing" })).toBe(
      "ICU, ventilator BSc Nursing",
    )
    expect(skillsTextFromExtra(null)).toBe("")
  })
})

describe("vacancy and submission validation", () => {
  it("rejects a closed date before the opened date and zero positions", () => {
    const base = { employerLeadId: "11111111-1111-4111-8111-111111111111", title: "Nurse", positions: 1, openedDate: "2026-12-01" }
    expect(vacancyInputSchema.safeParse({ ...base, status: "closed", closedDate: "2026-11-01" }).success).toBe(false)
    expect(vacancyInputSchema.safeParse({ ...base, positions: 0 }).success).toBe(false)
    expect(vacancyInputSchema.safeParse(base).success).toBe(true)
  })

  it("a submission needs an employer or a vacancy, and interview cannot predate sharing", () => {
    const base = { candidateLeadId: "11111111-1111-4111-8111-111111111111", sharedDate: "2026-12-10" }
    expect(submissionInputSchema.safeParse(base).success).toBe(false)
    expect(
      submissionInputSchema.safeParse({ ...base, vacancyId: "22222222-2222-4222-8222-222222222222", interviewDate: "2026-12-01" }).success,
    ).toBe(false)
    expect(
      submissionInputSchema.safeParse({ ...base, employerLeadId: "22222222-2222-4222-8222-222222222222", outcome: "shortlisted" }).success,
    ).toBe(true)
    expect(
      submissionInputSchema.safeParse({ ...base, employerLeadId: "22222222-2222-4222-8222-222222222222", outcome: "maybe" }).success,
    ).toBe(false)
  })
})
