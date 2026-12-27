import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { foldTabsByWidth } from "@/lib/fold-tabs"
import { notePageDrawn, pageDrawn, refreshUnlessDrawn } from "@/lib/page-drawn"
import { countsWithout } from "@/lib/recruitment/lead-view"

describe("a list tells the same story everywhere at once", () => {
  it("an archived record leaves the tab counts together with its row", () => {
    const counts = { all: 10, due: 3, active: 6, closed: 4 }
    const categories = { active: ["open"], closed: ["lost"] }
    const gone = [{ stageCategory: "open", due: true }]
    expect(countsWithout(counts, categories, gone, (r) => r.due)).toEqual({ all: 9, due: 2, active: 5, closed: 4 })
    expect(countsWithout({ all: 0 }, {}, gone, () => false)).toEqual({ all: 0 })
  })
})

describe("tabs fold only where there is no room", () => {
  const tabs = ["a", "b", "c", "d", "e", "f"]
  it("six tabs all show on a wide screen, five on a small one", () => {
    const { shown, menus } = foldTabsByWidth(tabs, (t) => t === "a")
    expect(shown.map((x) => x.tab)).toEqual(tabs)
    expect(shown.filter((x) => x.className).map((x) => x.tab)).toEqual(["f"])
    expect(menus.map((m) => m.rest)).toEqual([["f"], []])
  })
  it("the open tab is never the one behind the dots", () => {
    const { shown } = foldTabsByWidth(tabs, (t) => t === "f")
    expect(shown.find((x) => x.tab === "f")!.className).toBeUndefined()
    expect(shown.filter((x) => !x.className)).toHaveLength(5)
  })
})

describe("a saved popup waits for the figures behind it", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal("window", { location: { pathname: "/dashboard/invoices/1" } })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  it("until the page is drawn again, and never longer than asked", async () => {
    refreshUnlessDrawn(() => {}, performance.now() + 1)
    let shown = false
    void pageDrawn(3000).then(() => (shown = true))
    await vi.advanceTimersByTimeAsync(1000)
    expect(shown).toBe(false)
    notePageDrawn()
    await vi.advanceTimersByTimeAsync(0)
    expect(shown).toBe(true)

    refreshUnlessDrawn(() => {}, performance.now() + 60_000)
    let gaveUp = false
    void pageDrawn(3000).then(() => (gaveUp = true))
    await vi.advanceTimersByTimeAsync(2999)
    expect(gaveUp).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(gaveUp).toBe(true)
  })
})
