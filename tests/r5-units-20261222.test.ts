/** Fix round 5 of 2026-12-22, pure logic and static rendering. */
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { attemptArchive } from "@/lib/archive-attempt"
import { LOADING_TIMEOUT_MS, skeletonGone, skeletonShown } from "@/components/loading-timeout"

afterEach(() => vi.useRealTimers())
const never = () => new Promise<never>(() => {})

describe("R5-03 nothing waits for ever", () => {
  it("an archive that never answers, with a check that never answers, ends in a retryable error within 10 s", async () => {
    vi.useFakeTimers()
    let outcome: unknown
    void attemptArchive(never, never).then((o) => (outcome = o))
    await vi.advanceTimersByTimeAsync(9_900)
    expect(outcome).toMatchObject({ ok: false, error: expect.stringContaining("Try again") })
  })

  it("an archive that went through although the answer was lost is a success", async () => {
    vi.useFakeTimers()
    const outcome = attemptArchive(never, async () => true)
    await vi.advanceTimersByTimeAsync(7_600)
    expect(await outcome).toEqual({ ok: true })
  })

  it("a refusal keeps the server's reason, and a late answer still counts", async () => {
    expect(await attemptArchive(async () => ({ error: "Reverse the payment first." }), async () => false)).toEqual({
      ok: false,
      error: "Reverse the payment first.",
    })
    vi.useFakeTimers()
    const late = vi.fn()
    const archive = () => new Promise<{ redirectTo: string }>((r) => setTimeout(() => r({ redirectTo: "/x" }), 12_000))
    const outcome = attemptArchive(archive, never, late)
    await vi.advanceTimersByTimeAsync(9_900)
    expect((await outcome).ok).toBe(false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(late).toHaveBeenCalledWith("/x")
  })

  it("skeletons that follow each other share one clock, so the reload notice comes within 10 s of waiting", () => {
    expect(LOADING_TIMEOUT_MS).toBeLessThan(10_000)
    expect(skeletonShown(1_000_000)).toBe(LOADING_TIMEOUT_MS)
    skeletonGone(1_003_000)
    expect(skeletonShown(1_003_050)).toBe(LOADING_TIMEOUT_MS - 3_050)
    skeletonGone(1_004_000)
    expect(skeletonShown(1_060_000)).toBe(LOADING_TIMEOUT_MS)
    skeletonGone(1_060_500)
  })
})

