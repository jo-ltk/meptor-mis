import { describe, expect, it } from "vitest"
import { entryDbErrorMessage } from "@/lib/entry-validation"
import { resolveMonth, resolveWeek } from "@/lib/report-periods"
import { emptyVacancy } from "@/app/(app)/dashboard/vacancies/vacancy-form-values"

describe("QA 2026-12-19 fixes", () => {
  it("weekly/monthly default to current period", () => {
    expect(resolveWeek(undefined, "2026-12-19", 1).range.from).toBe("2026-12-14")
    expect(resolveMonth(undefined, "2026-12-19").month).toBe("2026-12-01")
  })
  it("pool/schema DB errors get friendly messages, not masked throws", () => {
    expect(entryDbErrorMessage({ code: "XX000" })).toMatch(/busy/)
    expect(entryDbErrorMessage({ code: "42P01" })).toMatch(/migration/)
    expect(entryDbErrorMessage({ cause: { code: "53300" } })).toMatch(/busy/)
  })
  it("emptyVacancy is callable from server code", () => {
    expect(emptyVacancy("e1")).toMatchObject({ employerLeadId: "e1", status: "open", positions: 1 })
  })
})
