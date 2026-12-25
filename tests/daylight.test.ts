import { describe, expect, it } from "vitest"
import { daylight } from "@/lib/daylight"

describe("light in the sidebar", () => {
  it("shifts the light from night to day and back", () => {
    const sun = { sunrise: 398, sunset: 1091 }
    expect(daylight(120, sun)).toMatchObject({ light: 0, glow: 0 })
    expect(daylight(398, sun)).toMatchObject({ light: 0.45, glow: 1 })
    expect(daylight(745, sun)).toMatchObject({ light: 1, glow: 0 })
    expect(daylight(1200, sun)).toMatchObject({ light: 0 })
    expect(daylight(745, sun).height).toBeCloseTo(1, 3)
    expect(daylight(25, sun).height).toBeCloseTo(0, 3)
  })
})
