const PRODUCTION_HOST = "meptor-mis.vercel.app"
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

function normalizedHost(host: string) {
  return host.toLowerCase().replace(/\.$/, "")
}

function hostList(raw: string | undefined) {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((host) => normalizedHost(host.trim()))
      .filter(Boolean),
  )
}

/** Validate an explicitly configured staging origin before Playwright can create a browser or issue a request. */
export function resolveStagingBaseUrl(env: Record<string, string | undefined>): string {
  const raw = env.STAGING_BASE_URL?.trim()
  if (!raw) throw new Error("STAGING_BASE_URL is required; no browser test was started.")

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("STAGING_BASE_URL must be a valid absolute URL; no browser test was started.")
  }

  const host = normalizedHost(url.hostname)
  if (host === PRODUCTION_HOST) throw new Error("STAGING_BASE_URL cannot target the production host; no browser test was started.")
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
    throw new Error("STAGING_BASE_URL must be a bare origin without credentials, path, query, or fragment.")
  }

  if (LOOPBACK.has(host)) {
    if (env.STAGING_ALLOW_LOCAL !== "1") throw new Error("Local URLs require STAGING_ALLOW_LOCAL=1; no browser test was started.")
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Local staging URL must use HTTP or HTTPS.")
    return url.origin
  }

  if (url.protocol !== "https:") throw new Error("Remote staging URLs must use HTTPS; no browser test was started.")
  if (url.port && url.port !== "443") throw new Error("Remote staging URLs must use the standard HTTPS port.")
  const allowedHosts = hostList(env.STAGING_ALLOWED_HOSTS)
  if (allowedHosts.has(PRODUCTION_HOST)) throw new Error("STAGING_ALLOWED_HOSTS must not include the production host.")
  if (!allowedHosts.has(host)) throw new Error("STAGING_BASE_URL host is not in STAGING_ALLOWED_HOSTS; no browser test was started.")
  return url.origin
}
