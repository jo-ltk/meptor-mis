import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { heuristicFields } from "@/lib/cv-autofill/heuristic"
import { groundFields, CvAiOutputSchema, stripRoleSectionPrefix } from "@/lib/cv-autofill/fields"
import { MisEngine } from "@/lib/reporting/engine"

const read = (p: string) => readFileSync(p, "utf8")

describe("daily test 2026-12-22 fixes", () => {
  it("income marked Paid records the remainder payment; no stale empty banner", () => {
    const actions = read("src/app/(app)/dashboard/income/actions.ts")
    expect(actions).toContain('dedupeKey: `paid-status|${savedId}|')
    expect(actions).toContain("Partly paid needs a recorded payment")
    const page = read("src/app/(app)/dashboard/income/page.tsx")
    // Whoever may add income sees the list with its Add button; the "no data" banner is for the others only.
    expect(page).toMatch(/hasData \|\| ctx\.canImport \? \(\s*<IncomeTable/)
  })
  it("payments success clears submitted errors and returns redirectTo", () => {
    const form = read("src/components/form/form-kit.tsx")
    expect(form).toContain("const succeeded = !result?.error && !result?.fields")
    expect(form).toContain("if (succeeded) setSubmitted(false)")
    const actions = read("src/app/(app)/dashboard/business-development/actions.ts")
    expect(actions).toContain("return { redirectTo: `/dashboard/payments?saved=recorded` }")
    expect(actions).toContain("return { redirectTo: `${path}?saved=allocated` }")
  })
  it("data as of uses global activity, not the scoped page load", () => {
    const load = read("src/lib/reporting/load.ts")
    expect(load).toContain('AS "latestActivityDate"')
    expect(load).toContain("globalLatestActivityDate: latestActivityDate ?? null")
    const engine = new MisEngine({
      stages: [],
      leads: [],
      events: [],
      income: [],
      payments: [],
      targets: [],
      fxRates: [],
      settings: { baseCurrency: "INR", currencies: ["INR"], overdueIncludesOnHold: false, weekStartDay: 1, fyStartMonth: 4 },
      today: "2026-12-22",
      lastImportDate: null,
      globalLatestActivityDate: "2026-12-22",
    })
    expect(engine.latestActivityDate()).toBe("2026-12-22")
    expect(engine.dataAsOf()).toBe("2026-12-22")
  })
  it("invoice payments received: payment +, reversal −", () => {
    const pdf = read("src/lib/business-development/invoice-pdf.tsx")
    expect(pdf).toContain('p.reversal ? "− " : "+ "')
    expect(pdf).not.toContain('p.reversal ? "+ " : "− "')
  })
  it("CV job role drops the Experience section prefix", () => {
    expect(stripRoleSectionPrefix("Experience Sales Executive")).toBe("Sales Executive")
    const cv = "Arun Kumar Nair\nExperience Sales Executive\nKochi\narun@example.com\n98470 12345"
    expect(heuristicFields(cv).fields.jobRole).toBe("Sales Executive")
    const ai = groundFields(CvAiOutputSchema.parse({ jobRole: "Experience Sales Executive" }), cv)
    expect(ai.fields.jobRole).toBe("Sales Executive")
  })
  it("search returns archived leads labelled Archived", () => {
    const mod = read("src/app/(app)/dashboard/lead-module.tsx")
    expect(mod).toContain("archivedMatches")
    expect(mod).toContain("archived: true")
    const table = read("src/app/(app)/dashboard/leads-table.tsx")
    expect(table).toContain("row.original.archived")
    expect(table).toContain("Archived")
  })
})
