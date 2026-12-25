import { describe, expect, it } from "vitest"
import { readableOn, contrast, hexToRgb } from "@/lib/branding/colour"
import { paletteFromPixels } from "@/lib/branding/logo-colours"
import { logoMessages, parseLogoSuggestion } from "@/lib/branding/logo-suggestion"
import { brandingInputSchema, brandingTokens, DEFAULT_BRANDING_INPUT } from "@/lib/branding/model"
import { matchPreset, themeFromColour } from "@/lib/branding/presets"

/** RGBA bytes: `count` pixels of each colour (a = 255 unless given). */
function pixels(...parts: Array<[string, number, number?]>) {
  const out: number[] = []
  for (const [hex, count, alpha = 255] of parts) for (let i = 0; i < count; i++) out.push(...hexToRgb(hex), alpha)
  return new Uint8ClampedArray(out)
}

describe("themeFromColour", () => {
  for (const colour of ["#1d4ed8", "#ffd400", "#7dd3fc", "#000000", "#e11d48", "#22c55e"]) {
    it(`${colour}: valid branding with readable buttons and text`, () => {
      const colours = themeFromColour(colour)
      const input = { ...DEFAULT_BRANDING_INPUT, colours, theme: { ...DEFAULT_BRANDING_INPUT.theme, brandColours: true } }
      expect(brandingInputSchema.safeParse(input).success).toBe(true)
      expect(contrast(colours.primary, readableOn(colours.primary))).toBeGreaterThanOrEqual(4.5)
      const t = brandingTokens(input, "light").root
      expect(contrast(t["--foreground"] ?? "#0c2328", t["--background"] ?? colours.background)).toBeGreaterThanOrEqual(7)
    })
  }

  it("keeps a dark brand colour as it is and is not mistaken for a preset", () => {
    expect(themeFromColour("#123456").primary).toBe("#123456")
    expect(matchPreset(themeFromColour("#123456"))).toBeNull()
  })

  it("falls back to the default green for a value that is not a colour", () => {
    expect(themeFromColour("blue").primary).toBe("#2f6b4f")
  })
})

describe("paletteFromPixels", () => {
  it("finds the brand colour and ignores the white background and transparent pixels", () => {
    const p = paletteFromPixels(pixels(["#ffffff", 600], ["#000000", 300, 0], ["#1d4ed8", 80]))
    expect(p[0]).toBe("#1d4ed8")
    expect(p).not.toContain("#ffffff")
  })

  it("prefers a colourful mark over a larger grey wordmark", () => {
    const p = paletteFromPixels(pixels(["#4b5563", 400], ["#e11d48", 60]))
    expect(p[0]).toBe("#e11d48")
    expect(p).toContain("#4b5563")
  })

  it("returns the darkest tone first for a monochrome logo", () => {
    expect(paletteFromPixels(pixels(["#9ca3af", 200], ["#111111", 100]))[0]).toBe("#111111")
  })

  it("returns nothing for an empty or fully transparent image", () => {
    expect(paletteFromPixels(new Uint8ClampedArray())).toEqual([])
    expect(paletteFromPixels(pixels(["#1d4ed8", 50, 0]))).toEqual([])
  })
})

describe("logo suggestion", () => {
  it("sends the image and the measured colours, with the company name cleaned", () => {
    const [system, user] = logoMessages("data:image/png;base64,AAAA", 'Acme "Co"\nLtd', ["#1d4ed8"])
    expect(system.role).toBe("system")
    expect(JSON.stringify(user.content)).toContain("data:image/png;base64,AAAA")
    expect(JSON.stringify(user.content)).toContain("#1d4ed8")
    expect(JSON.stringify(user.content)).not.toContain("\\n")
  })

  it("reads a reply wrapped in a code fence", () => {
    const s = parseLogoSuggestion(
      '```json\n{"primary":"#1D4ED8","palette":["#f59e0b","#1d4ed8","nope"],"name":"Coastal Blue","mood":"Calm and dependable.","taglines":["Hiring made simple","Your people, our priority"]}\n```',
    )
    expect(s).toEqual({
      primary: "#1d4ed8",
      palette: ["#f59e0b"],
      name: "Coastal Blue",
      mood: "Calm and dependable.",
      taglines: ["Hiring made simple", "Your people, our priority"],
    })
  })

  it("keeps only plain text from the model (no markup) and limits lengths", () => {
    const s = parseLogoSuggestion(
      JSON.stringify({ primary: "#abc", name: "<b>Bold</b>", mood: "x".repeat(500), taglines: ["<script>alert(1)</script>", 42, "ok"] }),
    )
    expect(s?.primary).toBe("#aabbcc")
    expect(s?.name).not.toMatch(/[<>]/)
    expect(s?.mood).toBe("")
    expect(s?.taglines.every((t) => !/[<>]/.test(t))).toBe(true)
    expect(s?.taglines).toContain("ok")
  })

  it("returns null without a usable primary colour or JSON", () => {
    expect(parseLogoSuggestion("I cannot see an image.")).toBeNull()
    expect(parseLogoSuggestion('{"primary":"blue"}')).toBeNull()
    expect(parseLogoSuggestion("{not json}")).toBeNull()
  })
})

describe("vision models", () => {
  it("defaults to the free image models and honours OPENROUTER_VISION_MODEL", async () => {
    const { DEFAULT_VISION_MODELS, visionModels } = await import("@/lib/assistant/openrouter")
    expect(visionModels({})).toEqual(DEFAULT_VISION_MODELS)
    expect(visionModels({ OPENROUTER_VISION_MODEL: "nvidia/nemotron-3.5-super-vl:free" })).toEqual(["nvidia/nemotron-3.5-super-vl:free"])
  })

  it("refuses a paid model unless paid models are allowed", async () => {
    const { visionModels } = await import("@/lib/assistant/openrouter")
    expect(visionModels({ OPENROUTER_VISION_MODEL: "openai/gpt-4o" })).toEqual([])
    expect(visionModels({ OPENROUTER_VISION_MODEL: "openai/gpt-4o", OPENROUTER_ALLOW_PAID_MODELS: "true" })).toEqual(["openai/gpt-4o"])
  })
})
