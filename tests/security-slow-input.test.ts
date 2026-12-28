/** Short crafted text must not hold the server: each of these patterns once took seconds or minutes. */
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { namedRecordPlan } from "@/lib/assistant/planner"
import { figureQuestion } from "@/lib/assistant/figure-question"
import { normaliseKey } from "@/lib/domain"
import { looksLikeBankMessage } from "@/lib/drop-to-fill/private"
import { kindOf } from "@/lib/imports/column-match"
import { incomeRecordSchema } from "@/lib/entry-validation"

const quickly = (run: () => unknown) => {
  const start = performance.now()
  run()
  expect(performance.now() - start).toBeLessThan(500)
}

describe("crafted text does not freeze the server", () => {
  it("punctuation, addresses, bank words and spaces", () => {
    quickly(() => normaliseKey(`a${"-".repeat(100_000)}a`))
    quickly(() => kindOf(`${"@.".repeat(20_000)} x`))
    quickly(() => looksLikeBankMessage(`account${" ".repeat(15_000)}z`))
    quickly(() => namedRecordPlan(`what stage is a${" ".repeat(5_000)}z`))
    quickly(() => figureQuestion(`hr${",and hr".repeat(30)} z`, undefined, "2026-12-28"))
    quickly(() => incomeRecordSchema.safeParse({ amount: `${"1".repeat(100_000)}x` }))
    expect(normaliseKey(" -- Follow  up: ")).toBe("follow up")
    expect(looksLikeBankMessage("Account   no:  123456")).toBe(true)
    expect(kindOf("a.b@example.co.in")).toBe("email")
  })
})
