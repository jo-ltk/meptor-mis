/**
 * Ready-made colour themes for organisation branding. Pure, shared by the onboarding wizard and the branding settings.
 *
 * A preset only fills the six stored brand colours (and, for Midnight, the default light/dark mode). Everything else in the
 * colour system (text, muted text, borders, inputs, hover tints, dark-mode variants) is derived from them by `brandingTokens`,
 * which enforces readable contrast. Success, warning and error keep the app's own accessible status colours so that a red
 * "overdue" never turns into a brand colour. Choosing a preset stores plain colours in the existing `branding` setting:
 * nothing new is persisted, and the selection is recognised again by comparing colours.
 */
import { COLOUR_KEYS, type BrandingInput, type ColourKey, type THEME_MODES } from "./model"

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
    id: "royal-purple",
    name: "Royal Purple",
    description: "Modern purple with soft lilac support.",
    colours: { primary: "#5b3cc4", secondary: "#e7e1f8", accent: "#f2eefc", background: "#f7f6fb", sidebar: "#ffffff", surface: "#ffffff" },
  },
  {
    id: "emerald-green",
    name: "Emerald Green",
    description: "Fresh emerald with deep green accents.",
    colours: { primary: "#047857", secondary: "#d6efe4", accent: "#ebf7f1", background: "#f4f8f6", sidebar: "#ffffff", surface: "#ffffff" },
  },
  {
    id: "warm-sunset",
    name: "Warm Sunset",
    description: "Burnt orange and coral on warm neutrals.",
    colours: { primary: "#c2410c", secondary: "#fbe2d5", accent: "#fdf0e8", background: "#faf6f2", sidebar: "#fffdfb", surface: "#fffdfb" },
  },
  {
    id: "midnight",
    name: "Midnight",
    description: "Dark workspace with a calm indigo accent.",
    colours: { primary: "#4338ca", secondary: "#e2e4f5", accent: "#eef0fa", background: "#f3f4f8", sidebar: "#ffffff", surface: "#ffffff" },
    mode: "dark",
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
