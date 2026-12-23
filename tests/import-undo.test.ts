import { describe, expect, it } from "vitest"
import { leadTouchedSinceImport, undoEligibility } from "@/lib/imports/service"

const now = new Date("2026-12-23T12:00:00Z")
const committedAt = new Date("2026-12-20T12:00:00Z")

describe("undoEligibility", () => {
  it("allows a committed lead import within 30 days", () => {
    expect(undoEligibility({ status: "committed", dataType: "candidate", committedAt }, now)).toBeNull()
    expect(undoEligibility({ status: "committed", dataType: "hr_service", committedAt }, now)).toBeNull()
  })
  it("rejects already undone, uncommitted, income/targets and old batches", () => {
    expect(undoEligibility({ status: "undone", dataType: "candidate", committedAt }, now)).toMatch(/already been undone/)
    expect(undoEligibility({ status: "staged", dataType: "candidate", committedAt: null }, now)).toMatch(/Only a saved/)
    expect(undoEligibility({ status: "committed", dataType: "income", committedAt }, now)).toMatch(/candidate, employer and HR/)
    expect(undoEligibility({ status: "committed", dataType: "targets", committedAt }, now)).toMatch(/candidate, employer and HR/)
    const old = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000)
    expect(undoEligibility({ status: "committed", dataType: "employer", committedAt: old }, now)).toMatch(/30 days/)
  })
})

describe("leadTouchedSinceImport", () => {
  const base = {
    batchId: "b1",
    updatedBatchId: null,
    updatedAt: committedAt,
    committedAt,
    hasPayment: false,
    hasStageEventAfter: false,
    hasSubmission: false,
  }
  it("untouched created lead is archived", () => {
    expect(leadTouchedSinceImport(base)).toBe(false)
    expect(leadTouchedSinceImport({ ...base, updatedBatchId: "b1" })).toBe(false)
  })
  it("keeps leads updated by another import, edited, paid, stage-moved or submitted", () => {
    expect(leadTouchedSinceImport({ ...base, updatedBatchId: "b2" })).toBe(true)
    expect(leadTouchedSinceImport({ ...base, updatedAt: new Date(committedAt.getTime() + 60 * 60 * 1000) })).toBe(true)
    expect(leadTouchedSinceImport({ ...base, hasPayment: true })).toBe(true)
    expect(leadTouchedSinceImport({ ...base, hasStageEventAfter: true })).toBe(true)
    expect(leadTouchedSinceImport({ ...base, hasSubmission: true })).toBe(true)
  })
})
