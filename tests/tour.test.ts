import { beforeEach, describe, expect, it, vi } from "vitest"
import { cardAt, holeFor, offersTour, onTourStart, rememberTour, startTour, TOUR_STEPS, tourSeen, veilPath } from "@/lib/tour"

describe("guided tour", () => {
  beforeEach(() => {
    const kept = new Map<string, string>()
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } })
  })

  it("is offered once per person, on the start pages only, and can be started again", () => {
    expect(tourSeen("a@x.in")).toBe(false)
    rememberTour("A@x.in")
    expect([tourSeen("a@x.in"), tourSeen("b@x.in")]).toEqual([true, false])
    expect([offersTour("/dashboard"), offersTour("/dashboard/my-day"), offersTour("/dashboard/candidates")]).toEqual([true, true, false])
    const run = vi.fn()
    const stop = onTourStart(run)
    startTour()
    stop()
    startTour()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it("does not ask again and again where nothing can be kept", () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("blocked") } })
    expect(tourSeen("a@x.in")).toBe(true)
    expect(() => rememberTour("a@x.in")).not.toThrow()
  })

  it("keeps the hole and the text inside the window, on a laptop and on a phone", () => {
    for (const [width, height] of [[1366, 768], [390, 844], [375, 667]])
      for (const r of [
        { left: 0, top: 56, width: 280, height: 500 },
        { left: width - 40, top: 8, width: 36, height: 36 },
        { left: 12, top: height - 90, width: width - 24, height: 80 },
      ]) {
        const hole = holeFor(r, width, height)
        expect(hole.x).toBeGreaterThanOrEqual(0)
        expect(hole.x + hole.w).toBeLessThanOrEqual(width)
        expect(hole.y + hole.h).toBeLessThanOrEqual(height)
        const card = cardAt(hole, { w: 320, h: 190 }, width, height)
        expect(card.left).toBeGreaterThanOrEqual(12)
        expect(card.left + 320).toBeLessThanOrEqual(width)
        expect(card.top).toBeGreaterThanOrEqual(12)
        expect(card.top + 190).toBeLessThanOrEqual(height)
        expect(veilPath(hole, width, height)).toMatch(/^path\(evenodd, "M0 0H/)
      }
  })

  it("every stop has something to point at and to say", () => {
    for (const s of TOUR_STEPS) expect([s.target.length > 0, s.title.length > 0, s.text.length > 0]).toEqual([true, true, true])
  })
})
