/**
 * Typed helper for browser calls to this app's own /api routes.
 *
 * Same-origin on purpose: the session cookie, the proxy's cross-site (Origin) check and tenant isolation all assume the browser
 * talks to the host that served the page, so there is no API base URL variable. A separate API host would need its own CORS,
 * cookie and CSRF design first. Route names are not secret; every route checks the session, permission and organisation itself.
 *
 * Never throws: answers `{ ok, data }` or `{ ok: false, status, error }`, with `aborted: true` when the caller's AbortSignal
 * cancelled it (an obsolete search, an unmounted component), so callers can ignore it.
 */
export const API_BASE = "/api"

export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string; aborted?: boolean }

export type ApiRequestInit = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  /** Query parameters; empty, null and undefined values are left out. */
  query?: Record<string, string | number | boolean | null | undefined>
  /** Sent as JSON. */
  body?: unknown
  signal?: AbortSignal
}

/** "/platform/x" or "platform/x" → "/api/platform/x?…". Absolute URLs are refused so calls cannot leave this origin. */
export function apiUrl(path: string, query?: ApiRequestInit["query"]): string {
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(path)) throw new Error("apiUrl takes a path under /api, not an absolute URL.")
  const clean = path.replace(/^\/?(api\/)?/, "")
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== "") params.set(k, String(v))
  const qs = params.toString()
  return `${API_BASE}/${clean}${qs ? `?${qs}` : ""}`
}

export async function apiRequest<T>(path: string, init: ApiRequestInit = {}): Promise<ApiResult<T>> {
  const { method = "GET", query, body, signal } = init
  let res: Response
  try {
    res = await fetch(apiUrl(path, query), {
      method,
      signal,
      credentials: "same-origin",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (e) {
    if (signal?.aborted || (e as { name?: string })?.name === "AbortError") return { ok: false, status: 0, error: "", aborted: true }
    return { ok: false, status: 0, error: "Network error. Check your connection and try again." }
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null
  if (!res.ok) {
    const error =
      data && typeof data.error === "string"
        ? data.error
        : res.status === 401
          ? "Please sign in."
          : res.status === 403
            ? "You do not have access to this."
            : "Something went wrong. Please try again."
    return { ok: false, status: res.status, error }
  }
  return { ok: true, status: res.status, data: data as T }
}
