import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

describe("perf / stale / search / 2FA fixes", () => {
  it("BD dashboard reads are bounded and never fanned out on the one transaction", () => {
    const src = read("src/lib/business-development/reports.ts")
    // One statement for all of them (db/together.ts), which is stricter than one after the other.
    expect(src).toContain("await together(")
    expect(src).not.toContain("Promise.all(")
    expect(src).not.toContain("let enquiries = await db.select()")
  })

  it("BD source/service/employee breakdown counts unspecified enquiries instead of showing 0", () => {
    const src = read("src/lib/business-development/reports.ts")
    expect(src).toContain('name: "Unspecified"')
    expect(src).toContain("x[field] == null")
  })

  it("income mutations revalidate every derived page at page level (no layout re-render) and refresh the list", () => {
    const actions = read("src/app/(app)/dashboard/income/actions.ts")
    expect(actions).toMatch(/"\/dashboard\/weekly",\s+"\/dashboard\/monthly",\s+"\/dashboard\/reports",\s+"\/dashboard",/)
    expect(actions).not.toContain('"layout"')
    for (const file of ["income-client.tsx", "income-extras-client.tsx"]) {
      const src = read(`src/app/(app)/dashboard/income/${file}`)
      // Not router.refresh() after a save: it can bring back the page from before it (tests/deep-test-stale-save-20261225.test.ts).
      expect(src).toContain("useRedrawAfterSave()")
      expect(src.match(/\bredraw\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(1)
    }
  })

  it("vacancies search is live (debounced), not Enter-only", () => {
    // The box also narrows the vacancies on screen while typing.
    const src = read("src/app/(app)/dashboard/vacancies/vacancy-list.tsx") + read("src/components/records/list-parts.tsx")
    expect(src).toContain("<LiveSearchInput")
    expect(src).toContain("onTyping={setTyped}")
    expect(read("src/components/business-development/live-search-input.tsx")).toContain("delay = 300")
  })

  it("stage history backfills skipped intermediate stages such as Contacted", () => {
    expect(read("src/lib/lead-milestones-db.ts")).toContain("recordIntermediateStages")
    expect(read("src/app/(app)/dashboard/candidate-actions.ts")).toContain('"baseline"')
    expect(read("src/app/(app)/dashboard/leads-actions.ts")).toContain('"observed"')
  })

  it("income target achievement basis is labelled", () => {
    expect(read("src/app/(app)/dashboard/income/income-live.tsx")).toContain("basis: collected by payment date")
    expect(read("src/app/(app)/dashboard/income/income-client.tsx")).toContain("Basis: achievement is collected income")
  })

  it("2FA verify times out with an error and retry; login navigates explicitly", () => {
    const verify = read("src/app/(app)/login/two-factor/verify-form.tsx")
    expect(verify).toContain("15_000")
    expect(verify).toContain("timed out")
    expect(verify).toContain("Too many attempts")
    expect(read("src/components/auth/LoginForm.tsx")).toContain('window.location.assign("/login/two-factor")')
  })

  it("lead detail failure shows retry instead of an endless skeleton, and prefetches on hover", () => {
    const src = read("src/app/(app)/dashboard/leads/lead-profile.tsx")
    expect(src).toContain("query.isError")
    expect(read("src/app/(app)/dashboard/leads/use-lead-list.ts")).toContain("prefetchQuery")
  })
})
