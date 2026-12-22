/**
 * Request-scoped memo (src/lib/request-memo.ts) and the proxy's render request id. Shared lookups must never cross a request,
 * a user (cookie) or a mutation: only a signed-in GET that is not a server action may share them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

let current = new Headers()
vi.mock("next/headers", () => ({ headers: async () => current }))

const { requestMemo, requestMemoSeed } = await import("@/lib/request-memo")
const { REQUEST_ID_HEADER } = await import("@/lib/request-id")
const { proxy } = await import("@/proxy")

const counter = () => {
  let n = 0
  return {
    fn: async () => ++n,
    get calls() {
      return n
    },
  }
}

describe("requestMemo", () => {
  beforeEach(() => {
    current = new Headers()
  })

  it("runs every time without a request id (tests, scripts, server actions)", async () => {
    const c = counter()
    await requestMemo("x", ["u"], c.fn)
    await requestMemo("x", ["u"], c.fn)
    expect(c.calls).toBe(2)
  })

  it("shares one result within a request", async () => {
    current = new Headers({ [REQUEST_ID_HEADER]: "r1", cookie: "mis.session_token=a" })
    const c = counter()
    expect(await requestMemo("x", ["u"], c.fn)).toBe(1)
    expect(await requestMemo("x", ["u"], c.fn)).toBe(1)
    expect(c.calls).toBe(1)
  })

  it("never shares across requests, users (cookies), names or arguments", async () => {
    const c = counter()
    current = new Headers({ [REQUEST_ID_HEADER]: "r2", cookie: "mis.session_token=a" })
    await requestMemo("x", ["u"], c.fn)
    await requestMemo("x", ["other"], c.fn)
    await requestMemo("y", ["u"], c.fn)
    current = new Headers({ [REQUEST_ID_HEADER]: "r2", cookie: "mis.session_token=b" })
    await requestMemo("x", ["u"], c.fn)
    current = new Headers({ [REQUEST_ID_HEADER]: "r3", cookie: "mis.session_token=a" })
    await requestMemo("x", ["u"], c.fn)
    expect(c.calls).toBe(5)
  })

  it("is off for server actions even when an id is present", async () => {
    current = new Headers({ [REQUEST_ID_HEADER]: "r4", cookie: "c", "next-action": "abc" })
    const c = counter()
    await requestMemo("x", ["u"], c.fn)
    await requestMemo("x", ["u"], c.fn)
    expect(c.calls).toBe(2)
  })

  it("drops an entry after its ttl (large values such as the reporting engine are not kept)", async () => {
    vi.useFakeTimers()
    try {
      current = new Headers({ [REQUEST_ID_HEADER]: "r8", cookie: "c" })
      const c = counter()
      await requestMemo("engine", ["u"], c.fn, { ttlMs: 5_000 })
      await requestMemo("engine", ["u"], c.fn, { ttlMs: 5_000 })
      expect(c.calls).toBe(1)
      vi.advanceTimersByTime(5_001)
      await requestMemo("engine", ["u"], c.fn, { ttlMs: 5_000 })
      expect(c.calls).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not remember a failure", async () => {
    current = new Headers({ [REQUEST_ID_HEADER]: "r5", cookie: "c" })
    let n = 0
    const flaky = async () => {
      if (++n === 1) throw new Error("boom")
      return n
    }
    await expect(requestMemo("x", ["u"], flaky)).rejects.toThrow("boom")
    expect(await requestMemo("x", ["u"], flaky)).toBe(2)
  })
})

describe("requestMemoSeed", () => {
  it("serves a seeded value within the same request only, and a later seed replaces an earlier one", async () => {
    current = new Headers({ [REQUEST_ID_HEADER]: "r6", cookie: "c" })
    await requestMemoSeed("x", ["k"], 7)
    const c = counter()
    expect(await requestMemo("x", ["k"], c.fn)).toBe(7)
    expect(c.calls).toBe(0)
    await requestMemoSeed("x", ["k"], 9)
    expect(await requestMemo("x", ["k"], c.fn)).toBe(9)
    current = new Headers({ [REQUEST_ID_HEADER]: "r7", cookie: "c" })
    expect(await requestMemo("x", ["k"], c.fn)).toBe(1)
  })

  it("does nothing without a request scope", async () => {
    current = new Headers()
    await requestMemoSeed("x", ["k2"], 7)
    const c = counter()
    expect(await requestMemo("x", ["k2"], c.fn)).toBe(1)
  })
})

describe("proxy render request id", () => {
  const forwarded = (res: Response) => res.headers.get(`x-middleware-request-${REQUEST_ID_HEADER}`)
  const signedIn = { cookie: "mis.session_token=abc" }

  it("sets a fresh id on a signed-in GET page request", () => {
    const a = forwarded(proxy(new NextRequest("http://localhost/dashboard", { headers: signedIn })))
    const b = forwarded(proxy(new NextRequest("http://localhost/dashboard", { headers: signedIn })))
    expect(a).toMatch(/^[0-9a-f-]{36}$/)
    expect(b).not.toBe(a)
  })

  it("sets none when MIS_REQUEST_MEMO=off (kill switch)", () => {
    vi.stubEnv("MIS_REQUEST_MEMO", "off")
    try {
      expect(forwarded(proxy(new NextRequest("http://localhost/dashboard", { headers: signedIn })))).toBeNull()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("replaces an id the client sent", () => {
    const res = proxy(new NextRequest("http://localhost/dashboard", { headers: { ...signedIn, [REQUEST_ID_HEADER]: "forged" } }))
    expect(forwarded(res)).not.toBe("forged")
  })

  it("never sets one for server actions or other methods, and strips a client-sent one", () => {
    const action = proxy(
      new NextRequest("http://localhost/dashboard", {
        method: "POST",
        headers: { ...signedIn, "next-action": "x", [REQUEST_ID_HEADER]: "forged" },
      }),
    )
    expect(forwarded(action)).toBeNull()
    const getAction = proxy(new NextRequest("http://localhost/dashboard", { headers: { ...signedIn, "next-action": "x" } }))
    expect(forwarded(getAction)).toBeNull()
    const publicPage = proxy(new NextRequest("http://localhost/login", { headers: { [REQUEST_ID_HEADER]: "forged" } }))
    expect(forwarded(publicPage)).toBeNull()
  })
})
