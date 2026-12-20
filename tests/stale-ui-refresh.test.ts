import { describe, expect, it } from "vitest"
import { unconfirmedHides } from "@/lib/use-refresh-until-confirmed"

describe("unconfirmedHides (TEST17 stale UI)", () => {
  it("keeps optimistic hides while a stale refresh still contains the row", () => {
    const hidden = new Set(["a", "b"])
    expect(unconfirmedHides(hidden, [{ id: "a" }, { id: "b" }, { id: "c" }])).toBe(hidden)
  })

  it("drops hides once fresh rows confirm the removal", () => {
    expect([...unconfirmedHides(new Set(["a", "b"]), [{ id: "b" }])]).toEqual(["b"])
    expect(unconfirmedHides(new Set(["a"]), [{ id: "c" }]).size).toBe(0)
  })

  it("no hides stays empty", () => {
    const empty = new Set<string>()
    expect(unconfirmedHides(empty, [{ id: "a" }])).toBe(empty)
  })
})
