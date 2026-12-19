import { describe, it, expect, vi, beforeEach } from "vitest"
import { GET as getLive } from "@/app/api/health/live/route"

import { GET as getHealth } from "@/app/api/health/route"

const mockExecute = vi.fn()

vi.mock("@/db", () => ({
  getDb: () => ({
    execute: mockExecute,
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
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "missing" }])
    const res = await getReady()
    expect(res.status).toBe(200)
    const body = await res.json()
    // 0056 (bdArchive) pending is reported per-feature but never blocks readiness.
    expect(body).toMatchObject({
      status: "ready",
      database: "ok",
      schema: "ok",
      features: { vacancies: "ready", team: "ready", bdArchive: "missing" },
    })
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
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce({ rows: [{ core: "ready", vacancies: "missing", team: "ready", bdArchive: "missing" }] })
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
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "no_access", team: "no_access", bdArchive: "missing" }])
    const res = await getReady()
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({
      status: "not_ready",
      schema: "no_access",
      features: { vacancies: "no_access", team: "no_access" },
    })
  })

  it("GET /api/health delegates to readiness check", async () => {
    mockExecute
      .mockResolvedValueOnce([{ "?column?": 1 }])
      .mockResolvedValueOnce([{ core: "ready", vacancies: "ready", team: "ready", bdArchive: "missing" }])
    const res = await getHealth()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe("ready")
  })
})
