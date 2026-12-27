/**
 * Defence-in-depth CSRF check for cookie-authenticated JSON API routes (src/proxy.ts).
 * The session cookie is already SameSite=Lax, and Next.js server actions compare Origin themselves; this closes the
 * remaining gap for plain route handlers. Browsers always send `Sec-Fetch-Site` and/or `Origin` on unsafe requests,
 * so a missing pair means a non-browser client (scripts, health probes), which carries no ambient cookie to abuse.
 */
import { serverEnv } from "@/config/server"
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])

export function isCrossSiteMutation(
  method: string,
  headers: { get(name: string): string | null },
  allowedHosts: readonly string[],
): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false
  const fetchSite = headers.get("sec-fetch-site")
  if (fetchSite === "cross-site") return true
  const origin = headers.get("origin")
  if (!origin) return false
  if (origin === "null") return true
  let originHost: string
  try {
    originHost = new URL(origin).host.toLowerCase()
  } catch {
    return true
  }
  return !allowedHosts.some((h) => h.toLowerCase() === originHost)
}

export function allowedHostsFor(request: { headers: { get(name: string): string | null }; nextUrl: { host: string } }): string[] {
  const hosts = [request.nextUrl.host]
  const host = request.headers.get("host")
  if (host) hosts.push(host)
  const forwarded = request.headers.get("x-forwarded-host")
  if (forwarded) hosts.push(forwarded.split(",")[0].trim())
  for (const v of [serverEnv.BETTER_AUTH_URL, serverEnv.NEXT_PUBLIC_APP_URL]) {
    if (!v) continue
    try {
      hosts.push(new URL(v).host)
    } catch {
      /* ignore malformed config */
    }
  }
  return hosts
}
