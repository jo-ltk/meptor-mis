import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiError, apiGet, apiKey, apiPagedQuery, apiQuery, isDenied, makeQueryClient } from "@/lib/query/api"

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

afterEach(() => vi.unstubAllGlobals())

describe("TanStack Query helpers", () => {
  it("apiGet returns data and throws ApiError with the HTTP status", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json(200, { a: 1 }))
        .mockResolvedValueOnce(json(403, { error: "No access." })),
    )
    await expect(apiGet("/x")).resolves.toEqual({ a: 1 })
    const err = (await apiGet("/x").catch((e: unknown) => e)) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(403)
    expect(err.message).toBe("No access.")
    expect(isDenied(err)).toBe(true)
    expect(isDenied(new ApiError("x", 500))).toBe(false)
  })

  it("keys start with the path so one invalidation covers every variant", () => {
    expect(apiKey("/p")).toEqual(["api", "/p"])
    expect(apiQuery("/p", { q: "a" }).queryKey).toEqual(["api", "/p", { q: "a" }])
    expect(apiPagedQuery("/p", { search: "" }).queryKey.slice(0, 2)).toEqual(["api", "/p"])
  })

  it("paged queries pass the cursor and stop when there is no next cursor", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { rows: [], nextCursor: null }))
    vi.stubGlobal("fetch", fetchMock)
    const opts = apiPagedQuery<{ nextCursor?: string | null }>("/p", { status: "paid" })
    await opts.queryFn!({ signal: new AbortController().signal, pageParam: "c1" } as never)
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/p?status=paid&cursor=c1")
    expect(opts.getNextPageParam({ nextCursor: null }, [], null, [])).toBeNull()
    expect(opts.getNextPageParam({ nextCursor: "c2" }, [], null, [])).toBe("c2")
  })

  it("never serves data as fresh and never retries", () => {
    const d = makeQueryClient().getDefaultOptions().queries!
    expect(d.staleTime).toBe(0)
    expect(d.retry).toBe(false)
  })

  // On the server a timer would keep the whole finished request in memory until it fires.
  it("leaves no clean-up timer behind on the server", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(200, { ok: 1 })))
    const timer = vi.spyOn(globalThis, "setTimeout")
    await makeQueryClient().fetchQuery(apiQuery("/once"))
    expect(timer.mock.calls.filter(([, ms]) => (ms ?? 0) >= 60_000)).toEqual([])
    timer.mockRestore()
  })

  it("shares one request between identical concurrent queries", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(200, { ok: 1 }))
    vi.stubGlobal("fetch", fetchMock)
    const client = makeQueryClient()
    await Promise.all([client.fetchQuery(apiQuery("/same")), client.fetchQuery(apiQuery("/same"))])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
