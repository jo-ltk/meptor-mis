import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { isDeterministicCountQuestion, reconcileCountPlan } from "@/lib/assistant/planner"

const read = (p: string) => readFileSync(p, "utf8")

describe("Add User dialog contrast", () => {
  // Root cause: the dialog is opened from the page hero, and ui-sdk top-layer popups stay in that
  // DOM subtree, inheriting hero-scope tokens (--foreground near-white) over the white popover.
  // Token classes (text-foreground) therefore stay white-on-white; colours must be explicit hex,
  // and popup surfaces must reset the inherited token scope in globals.css.
  it("closed Role select value uses explicit hex, not hero-inherited tokens", () => {
    const form = read("src/components/form/form-kit.tsx")
    expect(form).toContain("font-medium text-[#0c2328]")
    expect(form).toContain("dark:text-[#e8f0ef]")
    expect(form).not.toContain("data-placeholder:text-muted-foreground/70")
  })
  it("Generate button uses explicit hex background and text", () => {
    const users = read("src/app/(app)/dashboard/admin/users/users-client.tsx")
    expect(users).toContain("bg-white font-semibold text-[#0c2328]")
    expect(users).toContain("dark:bg-[#10272c] dark:text-[#e8f0ef]")
  })
  it("popup surfaces reset hero-scope tokens from popover tokens", () => {
    const css = read("src/app/(app)/globals.css")
    expect(css).toContain("--foreground: var(--popover-foreground)")
    expect(css).toContain("--background: var(--popover)")
    expect(css).toContain("--primary: #26565d")
    expect(css).toContain("--primary: #7cc3c1")
  })
})

describe("AI candidate counts are deterministic", () => {
  it("plain candidate count is a current all-time total, never a Joined claim", () => {
    const plan = reconcileCountPlan("How many candidates are there?", { intent: "pipeline", leadType: "candidate" })
    expect(plan).toMatchObject({ intent: "list", leadType: "candidate", period: "all_time" })
    expect(plan.stage).toBeUndefined()
    expect(isDeterministicCountQuestion("How many candidates are there?", plan)).toBe(true)
  })
  it("joined count without a period counts the current Joined stage only", () => {
    const plan = reconcileCountPlan("How many candidates joined?", { intent: "pipeline", leadType: "candidate" })
    expect(plan).toMatchObject({ intent: "list", stage: "Joined", period: "all_time" })
  })
  it("joined this month keeps the pipeline period figure", () => {
    const plan = reconcileCountPlan("How many candidates joined this month?", {
      intent: "pipeline",
      leadType: "candidate",
      stage: "Joined",
      period: "this_month",
    })
    expect(plan).toMatchObject({ intent: "pipeline", stage: "Joined", period: "this_month" })
    expect(isDeterministicCountQuestion("How many candidates joined this month?", plan)).toBe(true)
  })
  it("non-count and money questions are untouched", () => {
    expect(isDeterministicCountQuestion("Find Joel Thomas", { intent: "find", search: "Joel Thomas" })).toBe(false)
    expect(reconcileCountPlan("Total outstanding?", { intent: "income" })).toEqual({ intent: "income" })
  })
  it("route sends count summaries verbatim, model never re-phrases", () => {
    const route = read("src/app/api/assistant/route.ts")
    expect(route).toContain("plan = finalPlan(question, plan, engine.today)")
    expect(read("src/lib/assistant/planner.ts")).toContain("reconcileQuotationActivity(question, reconcileBdPlan(question, plan), today)")
    expect(route).toContain("isDeterministicMoneyQuestion(question, plan) || isDeterministicCountQuestion(question, plan)")
  })
})
