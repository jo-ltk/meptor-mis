import { describe, it, expect, vi, beforeEach } from "vitest"
import { GET as getLive } from "@/app/api/health/live/route"

import { GET as getHealth } from "@/app/api/health/route"

const mockExecute = vi.fn()

vi.mock("@/db", () => ({
  getDb: () => ({
    execute: mockExecute,
    // The probe runs sequentially in one transaction: set_config, SELECT 1, schema catalog query.
    transaction: async (fn: (tx: { execute: typeof mockExecute }) => Promise<unknown>) => fn({ execute: mockExecute }),
  }),
}))

describe("Health endpoints", () => {
  let getReady: () => Promise<Response>
  beforeEach(async () => {
    mockExecute.mockReset()
    vi.resetModules()
    ;({ GET: getReady } = await import("@/app/api/health/ready/route"))
  })

  it("GET /api/health/live returns 200 ok", async () => {
    const res = await getLive()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe("ok")
    expect(typeof body.timestamp).toBe("string")
  })

  it("GET /api/health/ready returns 200 when database responds and the schema is current", async () => {
    mockExecute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "missing" }])
      .mockResolvedValueOnce([{ ok: true }])
    const res = await getReady()
    expect(res.status).toBe(200)
    const body = await res.json()
    // 0056 (bdArchive) pending is reported per-feature but never blocks readiness.
    expect(body).toMatchObject({
      status: "ready",
      database: "ok",
      schema: "ok",
      features: { vacancies: "ready", team: "ready", bdArchive: "missing" },
      identity: "ok",
    })
  })

  it("GET /api/health/ready reports AI status without probing the provider, and never as working from a key alone", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "")
    mockExecute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "ready" }])
      .mockResolvedValueOnce([{ ok: true }])
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    try {
      const body = await (await getReady()).json()
      expect(body.ai).toBe("unconfigured")
      vi.stubEnv("OPENROUTER_API_KEY", "test-key")
      delete (globalThis as { __misAiOutcome?: unknown }).__misAiOutcome
      const cached = await (await getReady()).json() // served from the 30 s cache, AI status still fresh
      expect(cached.ai).toBe("configured_unverified")
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    }
  })

  it("GET /api/health/ready reports email configuration by variable name without blocking readiness", async () => {
    vi.stubEnv("RESEND_API_KEY", "")
    vi.stubEnv("MAIL_FROM", "")
    vi.stubEnv("DEMO_REQUEST_FROM_EMAIL", "")
    vi.stubEnv("DEMO_REQUEST_TO_EMAIL", "")
    mockExecute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "ready" }])
      .mockResolvedValueOnce([{ ok: true }])
    try {
      const res = await getReady()
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.email).toBe("unconfigured")
      expect(body.emailProblems.map((p: { variable: string }) => p.variable)).toEqual(
        expect.arrayContaining(["RESEND_API_KEY", "MAIL_FROM", "DEMO_REQUEST_TO_EMAIL"]),
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("GET /api/health/ready returns 503 without leaking internal errors when database fails", async () => {
    mockExecute.mockRejectedValueOnce(new Error("password authentication failed for user meptor_app"))
    const res = await getReady()
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toMatchObject({ status: "not_ready", database: "unavailable" })
    expect(JSON.stringify(body)).not.toContain("meptor_app")
    expect(JSON.stringify(body)).not.toContain("password")
  })

  it("GET /api/health/ready returns 503 schema behind when a required table is missing (code deployed before its migrations)", async () => {
    mockExecute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce({ rows: [{ core: "ready", vacancies: "missing", team: "ready", bdArchive: "missing" }] })
      // Direct-probe fallback (5e6c146): the table itself is queried and really is absent.
      .mockRejectedValue(Object.assign(new Error("relation does not exist"), { code: "42P01" }))
    const res = await getReady()
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({
      status: "not_ready",
      database: "ok",
      schema: "behind",
      features: { vacancies: "missing", team: "ready" },
    })
  })

  it("GET /api/health/ready distinguishes applied-but-ungranted (no_access) from missing", async () => {
    mockExecute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "no_access", team: "no_access", bdArchive: "missing" }])
      // Direct probes confirm: the objects exist but the runtime role is not granted them.
      .mockRejectedValue(Object.assign(new Error("permission denied"), { code: "42501" }))
    const res = await getReady()
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({
      status: "not_ready",
      schema: "no_access",
      features: { vacancies: "no_access", team: "no_access" },
    })
  })

  it("GET /api/health/ready is 503 identity misconfigured when PostgreSQL cannot verify identity tokens (TEST16 wipe)", async () => {
    process.env.DATABASE_IDENTITY_HMAC_KEY = "ab".repeat(32)
    mockExecute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "ready" }])
      .mockResolvedValueOnce([{ ok: false }])
    const res = await getReady()
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ status: "not_ready", schema: "ok", identity: "misconfigured" })
  })

  it("GET /api/health delegates to readiness check", async () => {
    mockExecute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "missing" }])
      .mockResolvedValueOnce([{ ok: true }])
    const res = await getHealth()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe("ready")
  })
})

describe("Health ready: outage behaviour", () => {
  let getReady: () => Promise<Response>
  beforeEach(async () => {
    mockExecute.mockReset()
    vi.resetModules()
    ;({ GET: getReady } = await import("@/app/api/health/ready/route"))
  })

  it("caches the ready result and shares one probe across concurrent polls (single-flight)", async () => {
    let calls = 0
    mockExecute.mockImplementation(async () => {
      calls++
      await new Promise((r) => setTimeout(r, 20))
      return calls < 3 ? [] : calls === 3 ? [{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "ready" }] : [{ ok: true }]
    })
    const responses = await Promise.all([getReady(), getReady(), getReady()])
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200])
    expect(mockExecute).toHaveBeenCalledTimes(4) // one sequential probe (incl. identity), not three
    const again = await getReady() // within the 30 s cache window: no new probe on the max-1 pool
    expect(again.status).toBe(200)
    expect(mockExecute).toHaveBeenCalledTimes(4)
  })

  it("answers 503 JSON (not a hang or 500) when the probe times out", async () => {
    vi.stubEnv("HEALTH_DB_TIMEOUT_MS", "50")
    vi.resetModules()
    try {
      const { GET } = await import("@/app/api/health/ready/route")
      mockExecute.mockImplementation(() => new Promise(() => {})) // socket wedged behind a saturated pooler
      const res = await GET()
      expect(res.status).toBe(503)
      expect(res.headers.get("content-type")).toContain("application/json")
      expect(await res.json()).toMatchObject({ status: "not_ready", database: "unavailable" })
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
