/**
 * The organisation's default theme against what this browser already uses. `stored`: the theme in use (null: never set). `applied`: the
 * default this browser last took over from an organisation. `seen`: this organisation's default when it was last looked at.
 * Returns the theme to switch to, or null to leave it alone.
 */
export function themeToApply(x: { stored: string | null; applied: string | null; seen: string | null; theme: string }): string | null {
  const changed = x.seen !== null && x.seen !== x.theme
  const ownChoice = x.stored !== null && x.stored !== x.applied
  if (ownChoice && !changed) return null
  // Without a stored theme the app is light (ThemeProvider in the root layout).
  return (x.stored ?? "light") === x.theme ? null : x.theme
}
