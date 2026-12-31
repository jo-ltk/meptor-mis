/**
 * Organisation branding: types, defaults, validation and the CSS-variable tokens derived from the brand colours.
 * Pure (no server imports) so the settings form, its live preview and the app shell all share one implementation.
 *
 * Stored as one JSON value under the `branding` key of the per-organisation `settings` table (RLS-isolated, migration
 * 0038), so no new table is needed. Uploaded images live in private storage; only their keys are stored here.
 */
import { z } from "zod"
import { buttonShade, ensureContrast, INK, luminance, mix, normaliseHex, readableOn, WHITE } from "./colour"

export const COLOUR_KEYS = ["primary", "secondary", "accent", "background", "sidebar", "surface"] as const
export type ColourKey = (typeof COLOUR_KEYS)[number]

/** The built-in Meptor look (mirrors :root in globals.css). Colours equal to these emit no override at all. */
export const DEFAULT_COLOURS: Record<ColourKey, string> = {
  primary: "#26565d",
  secondary: "#ddecea",
  accent: "#e7f3f2",
  background: "#f2f1ec",
  sidebar: "#ffffff",
  surface: "#ffffff",
}

export const COLOUR_LABELS: Record<ColourKey, { label: string; hint: string }> = {
  primary: { label: "Primary", hint: "Buttons, links, active menu item" },
  secondary: { label: "Secondary", hint: "Secondary buttons and soft fills" },
  accent: { label: "Accent", hint: "Hover and highlight tint" },
  background: { label: "Background", hint: "Page background" },
  sidebar: { label: "Sidebar", hint: "Sidebar surface" },
  surface: { label: "Surface / cards", hint: "Cards, menus and inputs" },
}

const hex = z
  .string()
  .trim()
  .refine((v) => normaliseHex(v) !== null, "Use a HEX colour such as #26565d.")
  .transform((v) => normaliseHex(v) as string)

const optionalEmail = z.union([z.literal(""), z.string().trim().max(160).pipe(z.email("Enter a valid contact email."))])
const optionalUrl = z
  .string()
  .trim()
  .max(200)
  .refine((v) => v === "" || (/^https?:\/\//i.test(v) && URL.canParse(v)), "Enter a full web address starting with https://")

export const THEME_MODES = ["light", "dark"] as const
export const DENSITIES = ["comfortable", "compact"] as const
export const SIDEBAR_STYLES = ["default", "brand"] as const
export const CARD_STYLES = ["bordered", "elevated", "flat"] as const

/** What the settings form submits and what is stored (logo / favicon keys are set by the server only). */
export const brandingInputSchema = z.object({
  identity: z.object({
    companyName: z.string().trim().max(80, "Company name must be 80 characters or fewer."),
    tagline: z.string().trim().max(120, "Tagline must be 120 characters or fewer."),
    contactEmail: optionalEmail,
    website: optionalUrl,
  }),
  // The main colour is corrected here, so no path can store or show a button that cannot be read.
  colours: z.object({ primary: hex.transform(buttonShade), secondary: hex, accent: hex, background: hex, sidebar: hex, surface: hex }),
  // "system" was offered once; a company saved with it reads as light and keeps its other theme settings.
  theme: z.object({ mode: z.preprocess((v) => (v === "system" ? "light" : v), z.enum(THEME_MODES)), brandColours: z.boolean() }),
  sidebar: z.object({
    defaultState: z.enum(["expanded", "collapsed"]),
    density: z.enum(DENSITIES),
    showLogo: z.boolean(),
    showName: z.boolean(),
    style: z.enum(SIDEBAR_STYLES),
  }),
  dashboard: z.object({
    welcomeMessage: z.string().trim().max(140, "Welcome message must be 140 characters or fewer."),
    density: z.enum(DENSITIES),
    cardStyle: z.enum(CARD_STYLES),
  }),
})
export type BrandingInput = z.output<typeof brandingInputSchema>

export type Branding = BrandingInput & {
  assets: { logoKey: string | null; faviconKey: string | null; logoType: string | null; faviconType: string | null; version: number }
}

export const DEFAULT_BRANDING_INPUT: BrandingInput = {
  identity: { companyName: "", tagline: "", contactEmail: "", website: "" },
  colours: { ...DEFAULT_COLOURS },
  theme: { mode: "light", brandColours: true },
  sidebar: { defaultState: "expanded", density: "comfortable", showLogo: true, showName: true, style: "default" },
  dashboard: { welcomeMessage: "", density: "comfortable", cardStyle: "bordered" },
}

export const DEFAULT_BRANDING: Branding = {
  ...DEFAULT_BRANDING_INPUT,
  assets: { logoKey: null, faviconKey: null, logoType: null, faviconType: null, version: 0 },
}

const storedAssetsSchema = z.object({
  logoKey: z.string().nullable(),
  faviconKey: z.string().nullable(),
  logoType: z.string().nullable(),
  faviconType: z.string().nullable(),
  version: z.number().int().min(0),
})

/** Tolerant read: stored JSON is validated section by section; anything invalid falls back to that section's default. */
export function normaliseBranding(raw: unknown): Branding {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const section = <K extends keyof BrandingInput>(key: K): BrandingInput[K] => {
    const shape = brandingInputSchema.shape[key] as unknown as z.ZodType<BrandingInput[K]>
    const parsed = shape.safeParse({ ...DEFAULT_BRANDING_INPUT[key], ...(r[key] as object | undefined) })
    return parsed.success ? parsed.data : DEFAULT_BRANDING_INPUT[key]
  }
  const assets = storedAssetsSchema.safeParse(r.assets)
  return {
    identity: section("identity"),
    colours: section("colours"),
    theme: section("theme"),
    sidebar: section("sidebar"),
    dashboard: section("dashboard"),
    assets: assets.success ? assets.data : DEFAULT_BRANDING.assets,
  }
}

export function brandingToInput(b: Branding): BrandingInput {
  return { identity: b.identity, colours: b.colours, theme: b.theme, sidebar: b.sidebar, dashboard: b.dashboard }
}

/** With the organisation id the browser may keep the image: the address then names one organisation's one version. */
export const assetUrl = (kind: "logo" | "favicon", version: number, organisationId?: string) =>
  `/api/branding/asset?kind=${kind}&v=${version}${organisationId ? `&o=${organisationId}` : ""}`

// ───────────────────────────── design tokens

export type Scheme = "light" | "dark"
export type TokenSet = { root: Record<string, string>; sidebar: Record<string, string> }

/** How far the soft tints are from the primary towards white. */
export const SOFT = { secondary: 0.86, accent: 0.93 }
/** A soft tint of the primary. A pale primary is deepened first: white mixed into light pink is only white. */
export const softTint = (primary: string, kind: keyof typeof SOFT) => mix(ensureContrast(primary, WHITE, 4.5), WHITE, SOFT[kind])

/** The theme colour for printed documents: always on white paper, and dark enough for white text on it. */
export const printBrand = (b: Pick<BrandingInput, "colours" | "theme">) =>
  ensureContrast(b.theme.brandColours ? b.colours.primary : DEFAULT_COLOURS.primary, WHITE, 4.5)

const DARK_BG = "#0a1b1f"
/** Neutral near-black the branded dark surfaces are mixed from. */
const DARK_BASE = "#0b0e0f"
const SHADOWS: Record<Scheme, Record<"elevated" | "flat", string>> = {
  light: { elevated: "0 6px 18px rgba(12, 35, 40, 0.1), 0 1px 3px rgba(12, 35, 40, 0.06)", flat: "none" },
  dark: { elevated: "0 6px 18px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.4)", flat: "none" },
}

/**
 * CSS variables for one colour scheme. Only values that differ from the built-in look are returned, so an organisation
 * that never customised anything renders byte-for-byte as before. Every foreground is computed from its background to
 * keep text readable, whatever colours are picked. Custom surface colours apply to the light scheme; in dark mode a changed
 * primary tints every dark surface (page, cards, sidebar, borders) and is lightened until it passes contrast on dark.
 * `all` returns the built-in values too, for a preview inside a page that already has another theme.
 */
export function brandingTokens(input: BrandingInput, scheme: Scheme, all = false): TokenSet {
  const root: Record<string, string> = {}
  const sidebar: Record<string, string> = {}
  const use = input.theme.brandColours
  const c = use ? input.colours : DEFAULT_COLOURS
  const changed = (k: ColourKey) => all || c[k] !== DEFAULT_COLOURS[k]

  const primaryChanged = changed("primary")
  // Dark: lighten until the primary reads on the dark page AND its (dark) button text reads on it; lightening helps both.
  const primary =
    scheme === "dark"
      ? ensureContrast(ensureContrast(ensureContrast(c.primary, DARK_BG, 4.5), mix(DARK_BASE, c.primary, 0.07), 4.5), INK, 4.5)
      : c.primary
  if (primaryChanged) {
    const hero = mix(primary, "#000000", scheme === "dark" ? 0.6 : 0.65)
    const onBrand = readableOn(primary)
    // The hover and pressed shades keep the button's text colour, so they must stay readable under it too.
    // Near black has no darker shade to go to, so it gets lighter instead.
    const towards = scheme === "dark" || luminance(primary) < 0.015 ? WHITE : "#000000"
    // A pale colour turns muddy when it is darkened as much as a deep one.
    const step = scheme === "dark" ? 0.2 : onBrand === WHITE ? 0.25 : 0.12
    const press = (t: number) => ensureContrast(mix(primary, towards, t), onBrand, 4.5)
    // The primary as text, border or line: dark enough for each surface it is put on (light: a pale yellow button keeps its yellow,
    // its links do not).
    const surfaces = scheme === "dark" ? [mix(DARK_BASE, c.primary, 0.17)] : [softTint(primary, "secondary"), c.background, c.surface]
    const ink = surfaces.reduce((shade, surface) => ensureContrast(shade, surface, 4.5), primary)
    Object.assign(root, {
      // globals.css maps these to --primary, --ring, --sidebar-primary, --chart-1 and --chart-5.
      "--brand": primary,
      "--brand-foreground": onBrand,
      "--brand-strong": press(step),
      "--brand-active": press(step * 1.6),
      "--brand-ink": ink,
      "--chart-2": scheme === "dark" ? mix(primary, DARK_BASE, 0.45) : mix(ink, WHITE, 0.55),
      "--chart-4": scheme === "dark" ? mix(primary, DARK_BASE, 0.3) : mix(ink, WHITE, 0.72),
      // Dashboard hero band follows the brand: a deep shade of the primary, a light tint for its glow, and its secondary text
      // (dates, subtitles) a pale tint of the brand instead of the built-in teal-grey.
      "--hero": hero,
      "--hero-muted": ensureContrast(mix("#f4f5f4", c.primary, 0.22), hero, 4.5),
      "--aqua": mix(primary, WHITE, 0.35),
    })
    if (scheme === "dark") {
      // The whole dark workspace follows the brand, not only its buttons: near-black page, cards, sidebar, borders and inputs
      // carry a little of the primary hue (the built-in dark look is teal for the same reason). Text is checked against each.
      const tone = (t: number) => mix(DARK_BASE, c.primary, t)
      const bg = tone(0.07)
      const card = tone(0.11)
      const raised = tone(0.17)
      const line = tone(0.26)
      const fg = ensureContrast(mix(WHITE, c.primary, 0.06), card, 7)
      Object.assign(root, {
        "--background": bg,
        "--foreground": fg,
        "--card": card,
        "--card-foreground": fg,
        "--popover": card,
        "--popover-foreground": fg,
        "--secondary": raised,
        "--secondary-foreground": ensureContrast(mix(primary, WHITE, 0.5), raised, 4.5),
        "--muted": raised,
        "--muted-foreground": ensureContrast(mix(fg, bg, 0.35), raised, 4.5),
        "--accent": raised,
        "--accent-foreground": fg,
        "--border": line,
        "--input": ensureContrast(mix(fg, bg, 0.6), bg, 3),
        "--row-border": line,
        "--sidebar": bg,
        "--sidebar-foreground": ensureContrast(mix(fg, bg, 0.15), bg, 4.5),
        "--sidebar-accent": raised,
        "--sidebar-accent-foreground": fg,
        "--sidebar-border": line,
      })
    }
  }

  if (scheme === "light") {
    const bg = c.background
    // Another primary also takes over the neutrals: text, muted fills, lines and table heads were mixed from the built-in teal.
    const retint = primaryChanged && c.primary !== DEFAULT_COLOURS.primary
    const fg = ensureContrast(retint ? mix(c.primary, "#000000", 0.75) : INK, bg, 7)
    if (retint || changed("background")) {
      Object.assign(root, {
        "--background": bg,
        "--foreground": fg,
        "--muted": mix(bg, fg, 0.05),
        "--muted-foreground": ensureContrast(mix(fg, bg, 0.3), bg, 4.5),
        "--border": mix(bg, fg, 0.16),
        "--input": ensureContrast(mix(fg, bg, 0.45), bg, 3),
        "--table-head": mix(bg, fg, 0.03),
        "--table-head-foreground": ensureContrast(mix(fg, bg, 0.2), mix(bg, fg, 0.03), 4.5),
        "--row-border": mix(bg, fg, 0.1),
        "--sidebar": bg,
        "--sidebar-foreground": ensureContrast(retint ? mix(fg, bg, 0.15) : "#33464a", bg, 4.5),
        "--sidebar-border": mix(bg, fg, 0.16),
      })
    }
    if (retint || changed("surface")) {
      const f = ensureContrast(fg, c.surface, 7)
      Object.assign(root, {
        "--card": c.surface,
        "--popover": c.surface,
        "--input-background": c.surface,
        "--card-foreground": f,
        "--popover-foreground": f,
      })
    }
    // Tints that were never picked follow a changed primary instead of staying the built-in teal.
    if (primaryChanged || changed("secondary")) {
      const secondary = changed("secondary") ? c.secondary : softTint(primary, "secondary")
      Object.assign(root, {
        "--secondary": secondary,
        "--secondary-foreground": ensureContrast(mix(primary, "#000000", 0.25), secondary, 4.5),
      })
    }
    if (primaryChanged || changed("accent")) {
      const accent = changed("accent") ? c.accent : softTint(primary, "accent")
      const on = ensureContrast(fg, accent, 7)
      Object.assign(root, {
        "--accent": accent,
        "--accent-foreground": on,
        "--row-hover": mix(accent, WHITE, 0.5),
        "--sidebar-accent": accent,
        "--sidebar-accent-foreground": on,
      })
    }
  }

  // Sidebar: the page's own ground, unless a different colour was picked for it (the presets' card white is not a pick) or the
  // "brand" style is chosen.
  const brandSidebar = input.sidebar.style === "brand"
  const ownSidebar = c.sidebar !== DEFAULT_COLOURS.sidebar && c.sidebar !== c.surface && c.sidebar !== c.background
  if (brandSidebar || (scheme === "light" && ownSidebar)) {
    const base = brandSidebar ? (scheme === "dark" ? mix(c.primary, "#000000", 0.55) : c.primary) : c.sidebar
    const on = readableOn(base)
    const tint = (t: number) => mix(base, on, t)
    Object.assign(root, {
      "--sidebar": base,
      "--sidebar-foreground": on,
      "--sidebar-border": tint(0.2),
      "--sidebar-accent": tint(0.12),
      "--sidebar-accent-foreground": on,
    })
    if (brandSidebar) Object.assign(root, { "--sidebar-primary": on, "--sidebar-primary-foreground": base, "--sidebar-ring": on })
    // Muted text, borders and inputs inside the sidebar follow the sidebar's own colour, not the page's.
    Object.assign(sidebar, { "--foreground": on, ...(brandSidebar && { "--primary-ink": on }), "--muted-foreground": ensureContrast(tint(0.35), base, 4.5), "--border": tint(0.2) })
    if (!brandSidebar) root["--sidebar-foreground"] = ensureContrast(c.primary === DEFAULT_COLOURS.primary ? "#33464a" : mix(c.primary, "#000000", 0.65), base, 4.5)
  }

  const card = input.dashboard.cardStyle
  if (card !== "bordered") root["--shadow-card"] = SHADOWS[scheme][card]
  return { root, sidebar }
}

const decl = (t: Record<string, string>) =>
  Object.entries(t)
    .map(([k, v]) => `${k}:${v}`)
    .join(";")

/** Stylesheet injected by the app shell. Values come only from validated HEX / enum fields, never free text. */
export function brandingCss(input: BrandingInput): string {
  const out: string[] = []
  for (const [scheme, sel] of [
    ["light", ":root:not(.dark)"],
    ["dark", "html.dark"],
  ] as const) {
    const t = brandingTokens(input, scheme)
    if (Object.keys(t.root).length) out.push(`${sel}{${decl(t.root)}}`)
    if (Object.keys(t.sidebar).length) out.push(`${sel} [data-sidebar="sidebar"]{${decl(t.sidebar)}}`)
  }
  if (input.sidebar.density === "compact")
    out.push(`[data-slot="sidebar-menu-button"]{padding-block:.3125rem}[data-slot="sidebar-group-label"]{height:1.75rem}`)
  if (input.dashboard.density === "compact") out.push(`[data-slot="card"]:not([data-size="sm"]){--card-spacing:.75rem;gap:.5rem}`)
  return out.join("\n")
}
