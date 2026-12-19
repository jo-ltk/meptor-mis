import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { AssetRejectedError, validateAsset } from "@/lib/branding/assets"
import { contrast, ensureContrast, isHex, normaliseHex, readableOn } from "@/lib/branding/colour"
import {
  brandingCss,
  brandingInputSchema,
  brandingToInput,
  brandingTokens,
  DEFAULT_BRANDING,
  DEFAULT_BRANDING_INPUT,
  DEFAULT_COLOURS,
  normaliseBranding,
  type BrandingInput,
} from "@/lib/branding/model"

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])
const ICO = new Uint8Array([0, 0, 1, 0, 1, 0, 0, 0])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const input = (over: Partial<BrandingInput> = {}): BrandingInput => ({ ...DEFAULT_BRANDING_INPUT, ...over })

describe("colour maths", () => {
  it("validates and normalises HEX", () => {
    expect(isHex("#26565D")).toBe(true)
    expect(isHex("26565d")).toBe(true)
    expect(isHex("#abc")).toBe(true)
    for (const bad of ["", "#12", "#12345", "#gggggg", "red", "rgb(0,0,0)", "#26565d;}"]) expect(isHex(bad)).toBe(false)
    expect(normaliseHex("ABC")).toBe("#aabbcc")
    expect(normaliseHex("#26565D")).toBe("#26565d")
  })
  it("picks readable text and repairs weak contrast", () => {
    expect(readableOn("#ffffff")).toBe("#0c2328")
    expect(readableOn("#000000")).toBe("#ffffff")
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 0)
    expect(contrast(ensureContrast("#cccccc", "#ffffff", 4.5), "#ffffff")).toBeGreaterThanOrEqual(4.5)
    expect(contrast(ensureContrast("#333333", "#111111", 4.5), "#111111")).toBeGreaterThanOrEqual(4.5)
  })
})

describe("branding validation", () => {
  const ok = brandingToInput(DEFAULT_BRANDING)
  it("accepts the defaults and normalises colours", () => {
    const r = brandingInputSchema.parse({ ...ok, colours: { ...ok.colours, primary: "ABC" } })
    expect(r.colours.primary).toBe("#aabbcc")
  })
  it("rejects bad colours, email, website and over-long text", () => {
    expect(brandingInputSchema.safeParse({ ...ok, colours: { ...ok.colours, primary: "blue" } }).success).toBe(false)
    expect(brandingInputSchema.safeParse({ ...ok, identity: { ...ok.identity, contactEmail: "nope" } }).success).toBe(false)
    expect(brandingInputSchema.safeParse({ ...ok, identity: { ...ok.identity, website: "javascript:alert(1)" } }).success).toBe(false)
    expect(brandingInputSchema.safeParse({ ...ok, identity: { ...ok.identity, website: "https://acme.example" } }).success).toBe(true)
    expect(brandingInputSchema.safeParse({ ...ok, identity: { ...ok.identity, companyName: "x".repeat(81) } }).success).toBe(false)
    expect(brandingInputSchema.safeParse({ ...ok, theme: { mode: "neon", brandColours: true } }).success).toBe(false)
  })
  it("reads damaged stored data section by section, falling back to defaults", () => {
    const b = normaliseBranding({ colours: { primary: "nope" }, theme: { mode: "dark", brandColours: true }, assets: "junk" })
    expect(b.colours).toEqual(DEFAULT_BRANDING.colours)
    expect(b.theme.mode).toBe("dark")
    expect(b.assets).toEqual(DEFAULT_BRANDING.assets)
    expect(normaliseBranding(null)).toEqual(DEFAULT_BRANDING)
  })
})

describe("design tokens", () => {
  it("emits nothing for the built-in look, so default organisations render exactly as before", () => {
    expect(brandingCss(DEFAULT_BRANDING_INPUT)).toBe("")
  })
  it("derives readable foregrounds from any brand colour", () => {
    for (const primary of ["#ffe14d", "#0a0a0a", "#7c3aed", "#26565e"]) {
      const t = brandingTokens(input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary } }), "light").root
      expect(contrast(t["--primary-foreground"], t["--primary"])).toBeGreaterThanOrEqual(4.5)
    }
    const dark = brandingTokens(input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#101040" } }), "dark").root
    expect(contrast(dark["--primary"], "#0a1b1f")).toBeGreaterThanOrEqual(4.5)
  })
  it("tints chart comparison and neutral series with a custom primary", () => {
    const colours = { ...DEFAULT_BRANDING_INPUT.colours, primary: "#5b3cc4" }
    for (const scheme of ["light", "dark"] as const) {
      const t = brandingTokens(input({ colours }), scheme).root
      expect(t["--chart-1"]).not.toBe(DEFAULT_COLOURS.primary)
      expect(t["--chart-2"]).not.toBe("#7dbdb8")
      expect(t["--chart-4"]).not.toBe("#9aa7a9")
    }
  })
  it("keeps text readable on custom dark backgrounds, surfaces and sidebars", () => {
    const t = brandingTokens(
      input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, background: "#101820", surface: "#18222c", sidebar: "#0b1218" } }),
      "light",
    )
    expect(contrast(t.root["--foreground"], "#101820")).toBeGreaterThanOrEqual(7)
    expect(contrast(t.root["--card-foreground"], "#18222c")).toBeGreaterThanOrEqual(7)
    expect(contrast(t.root["--muted-foreground"], "#101820")).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.root["--sidebar-foreground"], "#0b1218")).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.sidebar["--muted-foreground"], "#0b1218")).toBeGreaterThanOrEqual(4.5)
  })
  it("tints every dark surface with the brand colour and keeps its text readable", () => {
    for (const primary of ["#c2410c", "#5b3cc4", "#1d4ed8", "#ffe14d", "#0a0a0a"]) {
      const t = brandingTokens(input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary } }), "dark").root
      for (const k of ["--background", "--card", "--sidebar", "--border", "--muted", "--secondary", "--sidebar-accent"])
        expect(t[k], k).toMatch(/^#[0-9a-f]{6}$/)
      expect(t["--background"]).not.toBe("#0a1b1f")
      expect(contrast(t["--foreground"], t["--background"])).toBeGreaterThanOrEqual(7)
      expect(contrast(t["--card-foreground"], t["--card"])).toBeGreaterThanOrEqual(7)
      expect(contrast(t["--muted-foreground"], t["--muted"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--muted-foreground"], t["--background"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--sidebar-foreground"], t["--sidebar"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--secondary-foreground"], t["--secondary"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--primary"], t["--background"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--primary-foreground"], t["--primary"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--input"], t["--background"])).toBeGreaterThanOrEqual(3)
    }
  })
  it("tints the hero's secondary text with the brand and keeps it readable on the hero", () => {
    for (const scheme of ["light", "dark"] as const) {
      for (const primary of ["#c2410c", "#5b3cc4", "#ffe14d"]) {
        const t = brandingTokens(input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary } }), scheme).root
        expect(t["--hero-muted"]).toMatch(/^#[0-9a-f]{6}$/)
        expect(contrast(t["--hero-muted"], t["--hero"])).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
  it("ignores saved colours when the custom brand theme is switched off", () => {
    const i = input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#7c3aed" }, theme: { mode: "light", brandColours: false } })
    expect(brandingCss(i)).toBe("")
  })
  it("scopes light and dark overrides separately and only emits validated values", () => {
    const css = brandingCss(
      input({
        colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#7c3aed" },
        dashboard: { welcomeMessage: "</style><script>", density: "compact", cardStyle: "flat" },
      }),
    )
    expect(css).toContain(":root:not(.dark){")
    expect(css).toContain("html.dark{")
    expect(css).toContain("--shadow-card:none")
    expect(css).toContain('[data-slot="card"]')
    expect(css).not.toMatch(/<|script|welcome/i)
  })
  it("tints the sidebar with the brand colour in the brand style", () => {
    const t = brandingTokens(input({ sidebar: { ...DEFAULT_BRANDING_INPUT.sidebar, style: "brand" } }), "light")
    expect(t.root["--sidebar"]).toBe("#26565d")
    expect(contrast(t.root["--sidebar-foreground"], "#26565d")).toBeGreaterThanOrEqual(4.5)
  })
})

describe("logo / favicon validation", () => {
  it("accepts supported images by content, not by name", () => {
    expect(validateAsset("logo", PNG)).toBe("png")
    expect(validateAsset("logo", JPG)).toBe("jpg")
    expect(validateAsset("favicon", ICO)).toBe("ico")
    expect(validateAsset("favicon", PNG)).toBe("png")
  })
  it("rejects SVG, wrong types, empty and oversized files", () => {
    expect(() => validateAsset("logo", SVG)).toThrow(AssetRejectedError)
    expect(() => validateAsset("logo", ICO)).toThrow(/PNG, JPEG or WebP/)
    expect(() => validateAsset("favicon", JPG)).toThrow(/PNG or ICO/)
    expect(() => validateAsset("logo", new Uint8Array())).toThrow(/empty/)
    const big = new Uint8Array(512 * 1024 + 1)
    big.set(PNG)
    expect(() => validateAsset("logo", big)).toThrow(/too large/)
    const bigFav = new Uint8Array(128 * 1024 + 1)
    bigFav.set(PNG)
    expect(() => validateAsset("favicon", bigFav)).toThrow(/too large/)
  })
})

describe("toast / notification theme", () => {
  const css = readFileSync(path.join(process.cwd(), "src/app/(app)/globals.css"), "utf8")
  const toaster = css.match(/html \[data-sonner-toaster\] \{([^}]*)\}/)?.[1] ?? ""
  const decl = (name: string) => toaster.match(new RegExp(`--${name}:([^;]*);`))?.[1] ?? ""

  it("derives success and info toasts from the brand tokens, not --success/--accent or a hardcoded colour", () => {
    for (const name of ["success-bg", "success-border", "success-text", "info-bg", "info-border", "info-text"]) {
      expect(decl(name), name).toMatch(/var\(--primary(-strong)?\)/)
      expect(decl(name), name).not.toMatch(/--success|--accent|#[0-9a-f]{3,8}\b/i)
    }
    // Text mixes in the card foreground so a pale brand colour stays readable on the tint, light and dark.
    expect(decl("success-text")).toContain("var(--card-foreground)")
    expect(decl("info-text")).toContain("var(--card-foreground)")
    // Icon chip and leading stripe ride on currentColor (= the toast text colour), and the action is a brand button.
    expect(css).toMatch(/\.cn-toast \{[^}]*inset 3px 0 0 color-mix\(in oklab, currentColor/)
    expect(css).toMatch(/\.toast-icon-chip \{[^}]*background: color-mix\(in oklab, currentColor/)
    expect(css).toMatch(/\.cn-toast\[data-type="success"\] \[data-button\][^{]*\{[^}]*background: var\(--primary\);/)
  })

  it("keeps warning and error toasts on their semantic tokens", () => {
    for (const name of ["warning-bg", "warning-border", "warning-text"]) expect(decl(name), name).toContain("--warning")
    for (const name of ["error-bg", "error-border", "error-text"]) expect(decl(name), name).toContain("--destructive")
  })

  it("themes the notification bell panel with brand tokens and no hardcoded colours", () => {
    const bell = readFileSync(path.join(process.cwd(), "src/components/notifications/notification-bell.tsx"), "utf8")
    expect(bell).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(bell).toContain("bg-primary") // unread badge and dot
    expect(bell).toContain("data-highlighted:bg-primary/10") // row highlight follows the brand, not the teal --accent
  })
})
