import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { AssetRejectedError, validateAsset } from "@/lib/branding/assets"
import { buttonShade, contrast, ensureContrast, isHex, normaliseHex, readableOn } from "@/lib/branding/colour"
import {
  brandingCss,
  brandingInputSchema,
  brandingToInput,
  brandingTokens,
  DEFAULT_BRANDING,
  DEFAULT_BRANDING_INPUT,
  DEFAULT_COLOURS,
  normaliseBranding,
  printBrand,
  type BrandingInput,
} from "@/lib/branding/model"
import { applyColour } from "@/lib/branding/presets"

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

const OWN = ["#e11d48", "#7c3aed", "#ffe600", "#000000", "#ffc0cb", "#ffffff", "#808080", "#00ff00", "#26565e"]

describe("one own colour", () => {
  it("keeps a usable colour and only darkens one that cannot carry text", () => {
    for (const c of ["#e11d48", "#7c3aed", "#000000", "#ffc0cb"]) expect(buttonShade(c)).toBe(c)
    for (const c of ["#ffffff", "#808080"]) expect(buttonShade(c)).not.toBe(c)
    for (const c of OWN) {
      expect(contrast(buttonShade(c), readableOn(buttonShade(c))), c).toBeGreaterThanOrEqual(4.5)
      expect(buttonShade(buttonShade(c)), c).toBe(buttonShade(c))
    }
  })
  it("cannot be stored unreadable, whatever the browser sends", () => {
    const r = brandingInputSchema.parse(input({ colours: { ...DEFAULT_COLOURS, primary: "#ffffff" } }))
    expect(r.colours.primary).toBe(buttonShade("#ffffff"))
  })
  for (const colour of OWN)
    it(`${colour}: button, hover, pressed, link and tint are readable in light and dark`, () => {
      const i = brandingInputSchema.parse(applyColour(DEFAULT_BRANDING_INPUT, colour))
      for (const scheme of ["light", "dark"] as const) {
        const t = brandingTokens(i, scheme, true).root
        const read = (fg: string, bg: string) => expect(contrast(t[fg], t[bg]), `${scheme} ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5)
        for (const bg of ["--brand", "--brand-strong", "--brand-active"]) read("--brand-foreground", bg)
        for (const bg of ["--background", "--card", "--secondary", "--accent"]) read("--brand-ink", bg)
        read("--secondary-foreground", "--secondary")
        expect(new Set([t["--brand"], t["--brand-strong"], t["--brand-active"]]).size, `${scheme} states differ`).toBe(3)
      }
      expect(contrast(printBrand(i), "#ffffff")).toBeGreaterThanOrEqual(4.5)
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
    for (const primary of ["#ffe14d", "#e08a00", "#0a0a0a", "#7c3aed", "#26565e"]) {
      const t = brandingTokens(input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary } }), "light").root
      expect(contrast(t["--brand-foreground"], t["--brand"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--brand-foreground"], t["--brand-strong"])).toBeGreaterThanOrEqual(4.5)
    }
    const dark = brandingTokens(input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#101040" } }), "dark").root
    expect(contrast(dark["--brand"], "#0a1b1f")).toBeGreaterThanOrEqual(4.5)
  })
  it("tints chart comparison and neutral series with a custom primary", () => {
    const colours = { ...DEFAULT_BRANDING_INPUT.colours, primary: "#5b3cc4" }
    for (const scheme of ["light", "dark"] as const) {
      const t = brandingTokens(input({ colours }), scheme).root
      expect(t["--brand"]).not.toBe(DEFAULT_COLOURS.primary)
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
      expect(contrast(t["--brand"], t["--background"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--brand-foreground"], t["--brand"])).toBeGreaterThanOrEqual(4.5)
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
  it("moves the soft tints along when only the primary was changed", () => {
    const t = brandingTokens(input({ colours: { ...DEFAULT_BRANDING_INPUT.colours, primary: "#b91c1c" } }), "light").root
    for (const k of ["--secondary", "--accent", "--sidebar-accent", "--row-hover"]) expect(t[k], k).toMatch(/^#f[0-9a-f]{5}$/)
    expect(contrast(t["--secondary-foreground"], t["--secondary"])).toBeGreaterThanOrEqual(4.5)
  })
  it("prints in the theme colour, dark enough for white text", () => {
    expect(printBrand(input())).toBe(DEFAULT_COLOURS.primary)
    expect(contrast(printBrand(input({ colours: { ...DEFAULT_COLOURS, primary: "#ffe14d" } })), "#ffffff")).toBeGreaterThanOrEqual(4.5)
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
  it("gives the sidebar the page's own ground unless another colour was picked for it", () => {
    const colours = { ...DEFAULT_COLOURS, primary: "#334155", background: "#f6f7f9" }
    for (const surface of ["#ffffff", "#fffdfb"]) {
      // The presets' card white in the sidebar slot is not a pick.
      const t = brandingTokens(input({ colours: { ...colours, surface, sidebar: surface } }), "light").root
      expect(t["--sidebar"]).toBe("#f6f7f9")
      expect(contrast(t["--sidebar-foreground"], "#f6f7f9")).toBeGreaterThanOrEqual(4.5)
    }
    const dark = brandingTokens(input({ colours }), "dark").root
    expect(dark["--sidebar"]).toBe(dark["--background"])
    expect(brandingTokens(input({ colours: { ...colours, sidebar: "#ffe9d6" } }), "light").root["--sidebar"]).toBe("#ffe9d6")
    // A dark page with an untouched sidebar: the menu's words turn light with it.
    const night = brandingTokens(input({ colours: { ...DEFAULT_COLOURS, background: "#101820" } }), "light").root
    expect(contrast(night["--sidebar-foreground"], night["--sidebar"])).toBeGreaterThanOrEqual(4.5)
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
  const toaster = css.match(/html \[data-sonner-toaster\]\[data-sonner-theme\] \{([^}]*)\}/)?.[1] ?? ""
  const decl = (name: string) => toaster.match(new RegExp(`--${name}:([^;]*);`))?.[1] ?? ""

  it("derives info toasts from the brand tokens, not --success/--accent or a hardcoded colour", () => {
    for (const name of ["info-bg", "info-border", "info-text"]) {
      expect(decl(name), name).toMatch(/var\(--primary(-strong)?\)/)
      expect(decl(name), name).not.toMatch(/--success|--accent|#[0-9a-f]{3,8}\b/i)
    }
    // Text mixes in the card foreground so a pale brand colour stays readable on the tint, light and dark.
    expect(decl("info-text")).toContain("var(--card-foreground)")
    // The icon chip rides on currentColor (= the toast text colour), and the action is a brand button.
    expect(css).toMatch(/\.toast-icon-chip \{[^}]*background: color-mix\(in oklab, currentColor/)
    expect(css).toMatch(/\.cn-toast\[data-type="success"\] \[data-button\][^{]*\{[^}]*background: var\(--primary\);/)
  })

  it("keeps success, warning and error toasts on their semantic tokens", () => {
    for (const name of ["success-bg", "success-border", "success-text"]) expect(decl(name), name).toContain("--success")
    for (const name of ["warning-bg", "warning-border", "warning-text"]) expect(decl(name), name).toContain("--warning")
    for (const name of ["error-bg", "error-border", "error-text"]) expect(decl(name), name).toContain("--destructive")
  })

  it("themes the notification bell panel with brand tokens and no hardcoded colours", () => {
    const bell = ["notification-bell", "notification-list"].map((f) => readFileSync(`src/components/notifications/${f}.tsx`, "utf8")).join("")
    expect(bell).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(bell).toContain("bg-primary") // unread badge and dot
    expect(bell).toContain("data-highlighted:bg-primary/10") // row highlight follows the brand, not the teal --accent
  })
})

describe("one theme colour", () => {
  const css = readFileSync("src/app/(app)/globals.css", "utf8")

  it("defines the action tokens once, from --brand, for the page and for every popup", () => {
    for (const name of ["primary-strong", "ring", "sidebar-primary", "sidebar-ring", "chart-1", "chart-5"]) {
      const values = [...css.matchAll(new RegExp(`\\s--${name}: ([^;]+);`, "g"))].map((m) => m[1]).filter((v) => !v.includes("--hero"))
      expect(values, name).toEqual([expect.stringMatching(/^var\(--brand(-strong|-ink)?\)$/)])
    }
    expect(css.match(/--brand: #/g)).toHaveLength(2) // light and dark
  })

  // The sign-in, demo and landing pages show Meptor's own look; they are not a customer's workspace.
  it("has no brand colour written out in the workspace's code", () => {
    const files = ["src/app/(app)", "src/components"]
      .flatMap((dir) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => path.join(dir, f)))
      .filter((f) => f.endsWith(".tsx") && !/components[\\/](landing|auth)[\\/]/.test(f))
    expect(files.length).toBeGreaterThan(100)
    const literal = /#(26565d|1b444b|7cc3c1|9ad3d1|e7f3f2|ddecea|7dbdb8)\b|\b(bg|text|border|ring|fill|stroke|from|to|via)-(teal|green|emerald|cyan|lime)-\d/i
    expect(files.filter((f) => literal.test(readFileSync(f, "utf8")))).toEqual([])
  })
})

describe("no colour written out in the code", () => {
  // Brand definitions, the values for PDF / e-mail / canvas, Google's own logo and the chart's selectors for Recharts' defaults.
  const allowed = /[\\/](lib[\\/]branding[\\/]|lib[\\/]fixed-colours\.ts|GoogleMark\.tsx|ui[\\/]chart\.tsx)/
  const written = [
    /["'`(\[:\s]#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})\b(?![\w-])/i,
    /\b(?:rgba?|hsla?|oklch)\(\s*[\d.]/i,
    /\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b/,
  ]

  it("takes every colour from a token", () => {
    const found = readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((f) => path.join("src", f))
      .filter((f) => /\.tsx?$/.test(f) && !allowed.test(f))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .flatMap((line, i) => (written.some((r) => r.test(line.replace(/\/\/.*|error #\d+/g, ""))) ? [`${f}:${i + 1}`] : [])),
      )
    expect(found).toEqual([])
  })

  it("shades text, lines and table heads with another primary", () => {
    for (const primary of ["#b91c1c", "#ffe14d"]) {
      const t = brandingTokens(input({ colours: { ...DEFAULT_COLOURS, primary } }), "light").root
      for (const k of ["--foreground", "--muted", "--border", "--table-head", "--card-foreground"]) expect(t[k], k).toBeDefined()
      expect(contrast(t["--foreground"], t["--background"])).toBeGreaterThanOrEqual(7)
      expect(contrast(t["--muted-foreground"], t["--background"])).toBeGreaterThanOrEqual(4.5)
      expect(contrast(t["--sidebar-foreground"], t["--sidebar"])).toBeGreaterThanOrEqual(4.5)
    }
  })
})
