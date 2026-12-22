/**
 * TEST11 section B: false BD save-timeout errors, BD paid payments on the Income page,
 * deterministic AI outstanding/awaiting answers, archived BD tab click, IST/en-IN dates.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { greeting } from "@/components/fun/greeting"
import { bdHeuristicPlan, heuristicPlan, isDeterministicMoneyQuestion } from "@/lib/assistant/planner"
import { formatDate, formatDateTime, hourInTimeZone } from "@/lib/dates"
import { hasIdempotentSaveKey, SaveTimeoutError, withVerifiedSaveTimeout } from "@/lib/save-timeout"

const read = (p: string) => readFileSync(p, "utf8")
const never = () => new Promise<never>(() => {})

describe("BD save timeout: verify before error", () => {
  it("a timed-out idempotent save that landed returns success on the verify retry, no error", async () => {
    let attempts = 0
    const result = await withVerifiedSaveTimeout(
      () => {
        attempts += 1
        return attempts === 1 ? never() : Promise.resolve({ saved: true })
      },
      () => {
        attempts += 1
        return Promise.resolve({ saved: true })
      },
      5,
    )
    expect(result).toEqual({ saved: true })
  })

  it("only a second timeout surfaces the timeout error; non-idempotent saves are not retried", async () => {
    await expect(withVerifiedSaveTimeout(never, never, 5)).rejects.toBeInstanceOf(SaveTimeoutError)
    await expect(withVerifiedSaveTimeout(never, null, 5)).rejects.toBeInstanceOf(SaveTimeoutError)
    const data = new FormData()
    expect(hasIdempotentSaveKey(data)).toBe(false)
    data.set("submissionKey", "k")
    expect(hasIdempotentSaveKey(data)).toBe(true)
    const pay = new FormData()
    pay.set("idempotencyKey", "k")
    expect(hasIdempotentSaveKey(pay)).toBe(true)
  })

  it("form-kit verifies idempotent saves and the stall toast is dismissed once the save settles", () => {
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain("withVerifiedSaveTimeout")
    expect(kit).toContain("hasIdempotentSaveKey(data)")
    expect(read("src/components/pending-submit.tsx")).toContain('toast.dismiss("save-timeout")')
  })
})

describe("BD paid payments reflected in Income KPI area", () => {
  it("income page queries bd_payments, labels the KPI as recruitment/HR only, shows combined total", () => {
    const page = read("src/app/(app)/dashboard/income/page.tsx")
    expect(page).toContain("FROM bd_payments")
    expect(page).toContain("Business Development payments received")
    expect(read("src/app/(app)/dashboard/income/income-live.tsx")).toContain("excludes BD payments")
    expect(page).toContain("Combined collected (recruitment + HR + BD)")
    expect(page).toContain("reverses_payment_id IS NULL THEN amount_minor ELSE -amount_minor")
  })
})

describe("AI BD outstanding/awaiting answers are deterministic", () => {
  it("awaiting payment routes to BD unpaid invoices, not recruitment income", () => {
    expect(bdHeuristicPlan("Which invoices are awaiting payment?")).toMatchObject({
      intent: "bd",
      bdKind: "invoice",
      bdFilter: "unpaid",
    })
    expect(bdHeuristicPlan("Show BD payments awaiting")).toMatchObject({ intent: "bd", bdKind: "invoice", bdFilter: "unpaid" })
    expect(bdHeuristicPlan("Quotations awaiting approval")).toMatchObject({ intent: "bd", bdKind: "quotation", bdFilter: "pending" })
    expect(heuristicPlan([{ role: "user", content: "What is the total outstanding?" }], {})).toMatchObject({ intent: "income" })
  })

  it("outstanding/awaiting money questions bypass model re-phrasing", () => {
    expect(
      isDeterministicMoneyQuestion("invoices awaiting payment", { intent: "bd", bdKind: "invoice", bdFilter: "unpaid" }),
    ).toBe(true)
    expect(isDeterministicMoneyQuestion("total outstanding?", { intent: "income" })).toBe(true)
    expect(isDeterministicMoneyQuestion("collected this month?", { intent: "income" })).toBe(true)
    expect(isDeterministicMoneyQuestion("why did income fall?", { intent: "income" })).toBe(false)
    const route = read("src/app/api/assistant/route.ts")
    expect(route).toContain("isDeterministicMoneyQuestion(question, plan)")
    expect(route).toContain("!deterministic && !nobody && !stopAi()")
    const retrieve = read("src/lib/assistant/retrieve.ts")
    expect(retrieve).toContain("awaiting payment")
    expect(retrieve).toContain("outstandingTotals")
  })
})

describe("archived BD tab click works", () => {
  it("link tabs render anchors as links, not buttons that swallow the click", () => {
    const tabs = read("src/components/sdk/link-tabs.tsx")
    expect(tabs).toContain("onValueChange")
    expect(tabs).toContain("router.push(item.href")
    expect(tabs).toContain("cursor-pointer")
    expect(read("src/app/(app)/dashboard/admin/archived/page.tsx")).toContain('href: "/dashboard/admin/archived?tab=business"')
  })
})

describe("IST / en-IN dates and greeting everywhere", () => {
  it("greeting uses IST when the org zone is unset/UTC (02:57 IST is morning, not UTC evening)", () => {
    const at = new Date("2026-12-19T21:27:00Z") // 02:57 IST next day
    expect(greeting("UTC", at)).toBe("Good morning")
    expect(greeting("", at)).toBe("Good morning")
    expect(greeting("Asia/Kolkata", new Date("2026-12-20T03:30:00Z"))).toBe("Good morning") // 09:00 IST
    expect(hourInTimeZone("Asia/Kolkata", at)).toBe(2)
  })

  it("timestamps render en-IN in Asia/Kolkata, never UTC/US", () => {
    expect(formatDate("2026-12-19T20:00:00Z")).toBe("20/12/2026") // already 20th in IST
    expect(formatDateTime("2026-12-19T20:00:00Z")).toMatch(/20\/12\/2026, 1:30.*IST/i)
    expect(read("src/components/dashboard/latest-imports.tsx")).not.toContain("en-US")
    expect(read("src/app/(app)/dashboard/companies/[id]/page.tsx")).not.toContain("} UTC")
    expect(read("src/lib/dates.ts")).not.toContain('"en-GB"')
  })
})
