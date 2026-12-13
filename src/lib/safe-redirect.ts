/**
 * Post-sign-in destinations come from a query string (`?next=`) and sessionStorage, so they are attacker-controllable.
 * Only same-site absolute paths are allowed. Browsers treat a backslash like a slash ("/\evil.example" navigates to evil.example),
 * and tabs/newlines are stripped before parsing, so those are refused too. Client-safe: no server imports.
 */
export function safeRedirectPath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return fallback
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return fallback
  try {
    const resolved = new URL(value, "http://same-site.invalid")
    if (resolved.origin !== "http://same-site.invalid") return fallback
  } catch {
    return fallback
  }
  return value
}
