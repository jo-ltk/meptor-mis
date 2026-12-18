/**
 * Request-level optimisations: the shared same-origin API client (abortable, never throws, no absolute URLs) and the OpenRouter
 * retry rule (a busy reply is retried once; our own timeout is not, because the full time budget is already spent).
 */
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { apiRequest, apiUrl } from "@/lib/api-client"
import { complete, OpenRouterError } from "@/lib/assistant/openrouter"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("api client", () => {
  it("builds same-origin /api URLs and drops empty query values", () => {
    expect(apiUrl("/platform/billing/invoices", { search: "acme", status: "", page: null })).toBe(
      "/api/platform/billing/invoices?search=acme",
    )
    expect(apiUrl("api/organisations")).toBe("/api/organisations")
    expect(apiUrl("organisations/switch")).toBe("/api/organisations/switch")
  })

  it("refuses absolute URLs, so calls cannot leave this origin", () => {
    for (const u of ["https://evil.example/api/x", "//evil.example/x", "javascript:alert(1)"]) expect(() => apiUrl(u), u).toThrow()
  })

  it("returns data, the server's error text, or an aborted marker – never throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ items: [1] })),
    )
    expect(await apiRequest<{ items: number[] }>("/x")).toEqual({ ok: true, status: 200, data: { items: [1] } })

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "Not allowed here." }, { status: 403 })),
    )
    expect(await apiRequest("/x")).toEqual({ ok: false, status: 403, error: "Not allowed here." })

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>", { status: 500 })),
    )
    expect(await apiRequest("/x")).toMatchObject({ ok: false, status: 500, error: expect.stringMatching(/went wrong/) })

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline")
      }),
    )
    expect(await apiRequest("/x")).toMatchObject({ ok: false, status: 0, error: expect.stringMatching(/Network/) })

    const ctrl = new AbortController()
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_u: string, init: RequestInit) =>
          new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
      ),
    )
    const pending = apiRequest("/x", { signal: ctrl.signal })
    ctrl.abort()
    expect(await pending).toMatchObject({ ok: false, aborted: true })
  })

  it("sends JSON bodies with the same-origin cookie policy", async () => {
    const fetchMock = vi.fn(async () => Response.json({}))
    vi.stubGlobal("fetch", fetchMock)
    await apiRequest("/organisations/switch", { method: "POST", body: { organisationId: "o1" } })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("/api/organisations/switch")
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", body: JSON.stringify({ organisationId: "o1" }) })
  })
})

describe("OpenRouter retries", () => {
  const configure = () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key")
    vi.stubEnv("OPENROUTER_MODEL", "google/gemma-4-31b-it:free")
    vi.stubEnv("OPENROUTER_RETRY_DELAY_MS", "0")
  }

  it("does not retry after its own timeout (the time budget is spent)", async () => {
    configure()
    const fetchMock = vi.fn(
      (_u: string, init: RequestInit) =>
        new Promise<Response>((_r, reject) =>
          init.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError"))),
        ),
    )
    vi.stubGlobal("fetch", fetchMock)
    const err = await complete([{ role: "user", content: "hi" }], { timeoutMs: 20 }).catch((e) => e)
    expect(err).toBeInstanceOf(OpenRouterError)
    expect((err as OpenRouterError).kind).toBe("timeout")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("still retries a quick gateway-timeout reply once", async () => {
    configure()
    let n = 0
    const fetchMock = vi.fn(async () =>
      ++n === 1 ? new Response("{}", { status: 504 }) : Response.json({ model: "m", choices: [{ message: { content: "ok" } }] }),
    )
    vi.stubGlobal("fetch", fetchMock)
    expect((await complete([{ role: "user", content: "hi" }])).text).toBe("ok")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
