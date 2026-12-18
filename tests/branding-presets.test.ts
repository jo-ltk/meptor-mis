import { describe, expect, it } from "vitest"
import { contrast } from "@/lib/branding/colour"
import { brandingInputSchema, brandingTokens, DEFAULT_BRANDING_INPUT } from "@/lib/branding/model"
import { applyPreset, BRAND_PRESETS, DEFAULT_PRESET, matchPreset } from "@/lib/branding/presets"

describe("branding presets", () => {
  it("offers six distinct named themes with Meptor Green first (the default)", () => {
    expect(BRAND_PRESETS.map((p) => p.name)).toEqual([
      "Meptor Green",
      "Ocean Blue",
      "Crimson Red",
      "Warm Sunset",
      "Golden Amber",
      "Slate Grey",
    ])
    expect(DEFAULT_PRESET.id).toBe("meptor-green")
  })

  for (const p of BRAND_PRESETS) {
    describe(p.name, () => {
      const input = applyPreset(DEFAULT_BRANDING_INPUT, p)

      it("is a valid stored branding value and is recognised again", () => {
        expect(brandingInputSchema.safeParse(input).success).toBe(true)
        expect(matchPreset(input.colours)?.id).toBe(p.id)
      })

      it("keeps button and body text readable (WCAG AA) in light and dark", () => {
        for (const scheme of ["light", "dark"] as const) {
          const t = brandingTokens(input, scheme).root
          const primary = t["--primary"] ?? input.colours.primary
          const onPrimary = t["--primary-foreground"]
          if (onPrimary) expect(contrast(primary, onPrimary)).toBeGreaterThanOrEqual(4.5)
          if (scheme === "light") {
            const bg = t["--background"] ?? input.colours.background
            expect(contrast(t["--foreground"] ?? "#0c2328", bg)).toBeGreaterThanOrEqual(7)
            if (t["--muted-foreground"]) expect(contrast(t["--muted-foreground"], bg)).toBeGreaterThanOrEqual(4.5)
          } else {
            expect(contrast(primary, "#0a1b1f")).toBeGreaterThanOrEqual(4.5)
          }
        }
      })
    })
  }

  it("applying a preset switches brand colours on and sets its mode only when it has one", () => {
    const base = { ...DEFAULT_BRANDING_INPUT, theme: { mode: "system" as const, brandColours: false } }
    expect(applyPreset(base, BRAND_PRESETS.find((p) => p.id === "ocean-blue")!).theme).toEqual({ mode: "system", brandColours: true })
    expect(applyPreset(base, { ...DEFAULT_PRESET, mode: "dark" }).theme).toEqual({ mode: "dark", brandColours: true })
  })

  it("custom colours match no preset", () => {
    expect(matchPreset({ ...DEFAULT_PRESET.colours, primary: "#123456" })).toBeNull()
  })
})
