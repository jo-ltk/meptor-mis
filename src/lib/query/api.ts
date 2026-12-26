import { infiniteQueryOptions, QueryClient, queryOptions } from "@tanstack/react-query"
import { apiRequest, type ApiRequestInit } from "@/lib/api-client"

/*
 * TanStack Query on top of the shared same-origin API client, for data the browser itself fetches from /api.
 * Server-rendered pages keep reading on the server (React Server Components + request memo); this is only for client reads.
 *
 * Isolation: the cache lives in one QueryProvider inside the signed-in dashboard layout. Switching organisation reloads the
 * page and signing out leaves that layout, so a cache never outlives the user + organisation it was filled for. Keys carry no
 * tenant id because every /api route resolves the organisation from the session on the server, never from the request.
 */

type Query = ApiRequestInit["query"]

/** A failed API call. `status` is the HTTP status (0 = network). Aborts are TanStack's own cancellations, not ApiErrors. */
/**
 * The organisation's own SaaS subscription, plan and billing history (read-only screens, changed only by the billing
 * provider): treated as fresh for 30 s so moving between Administration → Billing and the organisation's billing tab does
 * not ask again. The plan catalogue changes far less often. MIS money (income, invoices, payments) is not cached here.
 */
export const BILLING_FRESH_MS = 30_000
export const PLAN_CATALOGUE_FRESH_MS = 5 * 60_000

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export const isDenied = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 403)

/** GET through apiRequest, throwing on failure so TanStack Query sees errors. */
export async function apiGet<T>(path: string, { query, signal }: { query?: Query; signal?: AbortSignal } = {}): Promise<T> {
  const r = await apiRequest<T>(path, { query, signal })
  if (r.ok) return r.data
  if (r.aborted) throw new DOMException("Aborted", "AbortError")
  throw new ApiError(r.error, r.status)
}

/** Every key starts with "api" and the path, so `invalidateQueries({ queryKey: apiKey(path) })` refreshes all variants of it. */
export const apiKey = (path: string, query?: Query) => (query ? (["api", path, query] as const) : (["api", path] as const))

export const apiQuery = <T>(path: string, query?: Query) =>
  queryOptions({ queryKey: apiKey(path, query), queryFn: ({ signal }) => apiGet<T>(path, { query, signal }) })

/** Keyset-paged list (`nextCursor` in the answer, `cursor` in the query), matching src/lib/pagination.ts. */
export const apiPagedQuery = <T extends { nextCursor?: string | null }>(path: string, query: Record<string, string> = {}) =>
  infiniteQueryOptions({
    queryKey: [...apiKey(path, query), "pages"] as const,
    queryFn: ({ signal, pageParam }) => apiGet<T>(path, { query: { ...query, cursor: pageParam }, signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
  })

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Always stale: a screen shows what it already has at once, then re-checks with the server. Identical requests
        // that are in flight together are shared. Money, billing and permission answers are therefore never served stale
        // without a refetch; the gain is deduplication and instant repaint, not skipped requests.
        staleTime: 0,
        gcTime: 5 * 60_000,
        // Coming back to the tab asks nothing again by itself; the bell and RefreshOnReturn do, when what they show is old.
        refetchOnWindowFocus: false,
        // No automatic retries, as before: a failing server is not asked twice, and 4xx answers (sign-in, permission,
        // validation) are final. The screen shows the error; the next visit asks again.
        retry: false,
      },
      mutations: { retry: false },
    },
  })
}
