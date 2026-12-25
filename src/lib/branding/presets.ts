/**
 * Ready-made colour themes for organisation branding. Pure, shared by the onboarding wizard and the branding settings.
 *
 * A preset only fills the six stored brand colours (and, when a preset sets one, the default light/dark mode). Everything else in the
 * colour system (text, muted text, borders, inputs, hover tints, dark-mode variants) is derived from them by `brandingTokens`,
 * which enforces readable contrast. Success, warning and error keep the app's own accessible status colours so that a red
 * "overdue" never turns into a brand colour. Choosing a preset stores plain colours in the existing `branding` setting:
 * nothing new is persisted, and the selection is recognised again by comparing colours.
 */
import { buttonShade, ensureContrast, mix, normaliseHex, WHITE } from "./colour"
import { COLOUR_KEYS, softTint, type BrandingInput, type ColourKey, type THEME_MODES } from "./model"

export type BrandPreset = {
  id: string
  name: string
  description: string
  colours: Record<ColourKey, string>
  /** Default appearance the preset is designed for; unset keeps the person's current choice. */
  mode?: (typeof THEME_MODES)[number]
}

export const BRAND_PRESETS: readonly BrandPreset[] = [
  {
    id: "meptor-green",
    name: "Meptor Green",
    description: "The forest and sage greens of the Meptor site.",
    colours: { primary: "#2f6b4f", secondary: "#e4ebe0", accent: "#edf2ea", background: "#f6f5f1", sidebar: "#ffffff", surface: "#ffffff" },
  },
  {
    id: "ocean-blue",
    name: "Ocean Blue",
    description: "Professional blue on clean neutrals.",
    colours: { primary: "#1d4ed8", secondary: "#dce6fa", accent: "#edf3fd", background: "#f5f7fa", sidebar: "#ffffff", surface: "#ffffff" },
  },
  {
    id: "crimson-red",
    name: "Crimson Red",
    description: "Confident red for bold, energetic brands.",
    colours: { primary: "#b91c1c", secondary: "#f8dddd", accent: "#fcefef", background: "#faf6f6", sidebar: "#ffffff", surface: "#ffffff" },
  },
  {
    id: "warm-sunset",
    name: "Warm Sunset",
    description: "Burnt orange and coral on warm neutrals.",
    colours: { primary: "#c2410c", secondary: "#fbe2d5", accent: "#fdf0e8", background: "#faf6f2", sidebar: "#fffdfb", surface: "#fffdfb" },
  },
  {
    id: "golden-amber",
    name: "Golden Amber",
    description: "Warm gold for finance, hospitality and premium brands.",
    colours: { primary: "#a15c07", secondary: "#f7e7cf", accent: "#fbf3e6", background: "#faf7f1", sidebar: "#fffefb", surface: "#fffefb" },
  },
  {
    id: "slate-grey",
    name: "Slate Grey",
    description: "Quiet, neutral grey that suits any logo.",
    colours: { primary: "#334155", secondary: "#e2e6ec", accent: "#f0f2f5", background: "#f6f7f9", sidebar: "#ffffff", surface: "#ffffff" },
  },
]

export const DEFAULT_PRESET = BRAND_PRESETS[0]

/** The preset whose colours the draft uses exactly, or null for custom colours. */
export function matchPreset(colours: BrandingInput["colours"]): BrandPreset | null {
  return BRAND_PRESETS.find((p) => COLOUR_KEYS.every((k) => p.colours[k] === colours[k])) ?? null
}

/** The draft with a preset applied: its colours, brand colours switched on, and its mode when it has one. */
export function applyPreset(input: BrandingInput, preset: BrandPreset): BrandingInput {
  return {
    ...input,
    colours: { ...preset.colours },
    theme: { ...input.theme, brandColours: true, ...(preset.mode ? { mode: preset.mode } : {}) },
  }
}

/** The draft with one own colour applied. The colour stays as picked here; saving corrects it when it is unreadable (buttonShade). */
export function applyColour(input: BrandingInput, colour: string): BrandingInput {
  return { ...input, colours: { ...themeFromColour(colour), primary: colour }, theme: { ...input.theme, brandColours: true } }
}

/**
 * A full colour set built from one brand colour (picked by hand, or the main colour of an uploaded logo). The colour is kept
 * unless button text could not be read on it; the soft tints and the page background are mixed from it, so the workspace keeps
 * the brand's hue without turning loud.
 */
export function themeFromColour(colour: string): Record<ColourKey, string> {
  const primary = buttonShade(normaliseHex(colour) ?? DEFAULT_PRESET.colours.primary)
  return {
    primary,
    secondary: softTint(primary, "secondary"),
    accent: softTint(primary, "accent"),
    background: mix(ensureContrast(primary, WHITE, 4.5), "#f7f7f5", 0.96),
    sidebar: WHITE,
    surface: WHITE,
  }
}
