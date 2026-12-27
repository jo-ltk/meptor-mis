import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { unconfirmedHides } from "@/lib/use-refresh-until-confirmed"
import { DIALOG } from "@/components/sdk/styles"

const read = (p: string) => readFileSync(p, "utf8")

describe("daily test 2026-12-20 fixes", () => {
  it("candidate form unlocks after timeout and save returns redirectTo", () => {
    const form = read("src/components/form/form-kit.tsx")
    expect(form).not.toContain("startTransition")
    expect(form).toContain("setPending(false)")
    const actions = read("src/app/(app)/dashboard/candidate-actions.ts")
    expect(actions).toContain("redirectTo: `/dashboard/candidates?scope=all&lead=")
    expect(actions).not.toContain("redirect(`/dashboard/candidates")
  })
  it("archive hide is confirmed only when fresh rows drop the record", () => {
    expect([...unconfirmedHides(new Set(["a"]), [{ id: "a" }])]).toEqual(["a"])
    expect([...unconfirmedHides(new Set(["a"]), [{ id: "b" }])]).toEqual([])
    const list = read("src/app/(app)/dashboard/leads/use-lead-list.ts")
    expect(list).toContain("unconfirmedHides(hidden, served)")
    expect(list).toContain("useRefreshUntilConfirmed(")
  })
  it("income KPI refresh window matches saved-row window", () => {
    const income = read("src/app/(app)/dashboard/income/income-client.tsx")
    expect(read("src/app/(app)/dashboard/income/income-live.tsx")).toContain("const SAVED_ROW_MS = 45_000")
    expect(income).toContain("useRefreshUntilConfirmed(router, unconfirmed, SAVED_ROW_MS)")
  })
  it("add user dialog uses theme tokens, not forced white", () => {
    const users = read("src/app/(app)/dashboard/admin/users/users-client.tsx")
    expect(users).toContain("cn(DIALOG,")
    expect(DIALOG).toContain("bg-popover text-popover-foreground")
    expect(users).not.toContain("bg-white p-4 text-sm text-neutral-900")
  })
  it("slow AI planner does not block the answer step", () => {
    const route = read("src/app/api/assistant/route.ts")
    expect(route).toContain("const PLANNER_TIMEOUT_MS = 4_000")
    expect(route).toContain('e.kind !== "timeout" && e.kind !== "unavailable"')
  })
  it("error auto-retry is per path, not once per session", () => {
    const err = read("src/app/(app)/dashboard/error.tsx")
    expect(err).toContain("meptor-error-auto-retry:${window.location.pathname}")
  })
})
