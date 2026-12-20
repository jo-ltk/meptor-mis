import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { isDeterministicCountQuestion, reconcileCountPlan } from "@/lib/assistant/planner"

const read = (p: string) => readFileSync(p, "utf8")

describe("Add User dialog contrast", () => {
  it("closed Role select value renders at full foreground strength", () => {
    const form = read("src/components/form/form-kit.tsx")
    expect(form).toContain("font-medium text-foreground data-placeholder:font-normal")
    expect(form).not.toContain("data-placeholder:text-muted-foreground/70")
  })
  it("Generate button has explicit background and foreground", () => {
    const users = read("src/app/(app)/dashboard/admin/users/users-client.tsx")
    expect(users).toContain("border-input bg-background font-semibold text-foreground")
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
    expect(route).toContain("reconcileCountPlan(question, reconcileBdPlan(question, plan))")
    expect(route).toContain("isDeterministicMoneyQuestion(question, plan) || isDeterministicCountQuestion(question, plan)")
  })
})
