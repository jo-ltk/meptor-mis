/** R8-08: one model step never takes longer than its limit, its retry included, and the chat's steps share one limit. */
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { complete } from "@/lib/assistant/openrouter"

let calls = 0
beforeEach(() => {
  calls = 0
  vi.stubEnv("OPENROUTER_API_KEY", "test-key")
  vi.stubEnv("OPENROUTER_RETRY_DELAY_MS", "100")
  vi.stubGlobal("fetch", (_: string, init: RequestInit) => {
    calls++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(new Response("", { status: 503 })), 600)
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer)
        reject(new Error("aborted"))
      })
    })
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("R8-08 the assistant's time limit", () => {
  it("does not start a retry that cannot finish inside the limit", async () => {
    const started = performance.now()
    await expect(complete([{ role: "user", content: "hi" }], { timeoutMs: 2_000, withinTimeout: true })).rejects.toMatchObject({ kind: "unavailable" })
    expect(calls).toBe(1)
    expect(performance.now() - started).toBeLessThan(2_000)
  })
  it("still retries when there is time, and for callers without the limit", async () => {
    await expect(complete([{ role: "user", content: "hi" }], { timeoutMs: 6_000, withinTimeout: true })).rejects.toBeTruthy()
    expect(calls).toBe(2)
    await expect(complete([{ role: "user", content: "hi" }], { timeoutMs: 2_000 })).rejects.toBeTruthy()
    expect(calls).toBe(4)
  })
  it("the route gives every model call what is left of 10 seconds", () => {
    const route = readFileSync("src/app/api/assistant/route.ts", "utf8")
    expect(route).toContain("const AI_BUDGET_MS = 10_000")
    expect(route.match(/aiTimeLeft\(\)/g)!.length).toBeGreaterThanOrEqual(3)
    expect(route.match(/withinTimeout: true/g)).toHaveLength(2)
  })
})
