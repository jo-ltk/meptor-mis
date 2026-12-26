/**
 * R1: figures stayed old after a save. A server action's answer already carries the page freshly drawn; every router.refresh() started
 * meanwhile REPLACED it and began again, so on a slow connection the new figures never landed until a manual reload.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { requiredText } from "@/components/form/form-kit"
import { REDRAW_GRACE_MS, isPageDrawn, notePageDrawn, refreshUnlessDrawn } from "@/lib/page-drawn"

const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .map((f) => join("src", f).replaceAll("\\", "/"))
  .filter((f) => /\.tsx?$/.test(f))
const read = (f: string) => readFileSync(f, "utf8")

/** Files that may call router.refresh(), and why. A save through a server action uses useRedrawAfterSave() instead. */
const MAY_REFRESH: Record<string, string> = {
  "src/lib/page-drawn.ts": "the one late retry",
  "src/lib/use-refresh-until-confirmed.ts": "retries after the grace period",
  "src/components/refresh-on-return.tsx": "Back/Forward and returning to the tab: no save involved",
  "src/app/(app)/dashboard/account/security/google-connection.tsx": "auth client (route handler)",
  "src/app/(app)/dashboard/account/security/security-client.tsx": "auth client (route handler)",
  "src/app/(app)/dashboard/admin/organisation/organisation-client.tsx": "fetch() to route handlers",
  "src/app/(app)/dashboard/admin/platform/demo-requests/requests-admin.tsx": "fetch() to a route handler",
  "src/app/(app)/dashboard/admin/users/users-client.tsx": "only for its route-handler calls (viaRoute)",
  "src/app/(app)/dashboard/onboarding/onboarding-form.tsx": "fetch() to a route handler",
  "src/app/(app)/dashboard/onboarding/onboarding-wizard.tsx": "opens another page",
  "src/app/(app)/login/two-factor/verify-form.tsx": "auth client (route handler)",
  "src/components/auth/DemoSetupFlow.tsx": "sign-in",
}

describe("R1 a save is never followed by a refresh that throws its answer away", () => {
  it("only the listed files call router.refresh()", () => {
    const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
    expect(files.filter((f) => /router\.refresh\(\)/.test(code(f)) && !MAY_REFRESH[f])).toEqual([])
  })

  it("every page notes when the server's version is drawn", () => {
    expect(read("src/components/page-header.tsx")).toContain("<PageDrawn>{children}</PageDrawn>")
  })

  it("payments, follow-ups and every form use the shared redraw", () => {
    for (const f of [
      "src/components/business-development/use-redraw.ts",
      "src/components/form/form-kit.tsx",
      "src/app/(app)/dashboard/follow-ups/complete-follow-up.tsx",
      "src/app/(app)/dashboard/income/income-client.tsx",
    ])
      expect(read(f), f).toContain("useRedrawAfterSave()")
  })
})

describe("refreshUnlessDrawn", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("window", { location: { pathname: "/dashboard/invoices/1" } })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("leaves the save's answer alone, then asks again a limited number of times if nothing was drawn", () => {
    const refresh = vi.fn()
    refreshUnlessDrawn(refresh, performance.now())
    vi.advanceTimersByTime(REDRAW_GRACE_MS - 1)
    expect(refresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(REDRAW_GRACE_MS * 5)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it("tells a form opened right after a save to wait until the page shows that save", () => {
    notePageDrawn()
    expect(isPageDrawn()).toBe(true)
    vi.advanceTimersByTime(1_000)
    refreshUnlessDrawn(vi.fn(), performance.now() + 1)
    expect(isPageDrawn()).toBe(false)
    vi.advanceTimersByTime(400)
    notePageDrawn()
    expect(isPageDrawn()).toBe(true)
    expect(read("src/components/business-development/popup.tsx")).toContain("<FromPage>{children}</FromPage>")
  })

  it("does nothing once staff have gone to another page", () => {
    const refresh = vi.fn()
    refreshUnlessDrawn(refresh, performance.now())
    window.location.pathname = "/dashboard"
    vi.advanceTimersByTime(REDRAW_GRACE_MS * 3)
    expect(refresh).not.toHaveBeenCalled()
  })
})

it("a question label gets a readable required message", () => {
  expect(requiredText("What went wrong?")).toBe("Please answer this question.")
  expect(requiredText("Reason")).toBe("Reason is required.")
})
