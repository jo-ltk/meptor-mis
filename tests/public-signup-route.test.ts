/**
 * POST /api/demo/start (public testing sign-up): open by default, closed by
 * DEMO_SIGNUP=off, honeypot/strict-schema/rate-limit abuse basics, and no way to
 * supply a role or organisation. Account creation itself is covered against a real
 * database in tests/demo-mode.test.ts (isolation included); here it is stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const createDemoAccount = vi.fn()
const rateLimitedResponse = vi.fn()

vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  connection: async () => {},
}))
vi.mock("@/lib/demo/service", () => ({ createDemoAccount: (...a: unknown[]) => createDemoAccount(...a) }))
vi.mock("@/lib/rate-limit", () => ({
  clientIp: () => "203.0.113.7",
  rateLimitedResponse: (...a: unknown[]) => rateLimitedResponse(...a),
}))

import { POST } from "@/app/api/demo/start/route"

const body = { name: "Test Person", email: "test@example.com", password: "a-long-enough-pass", website: "" }
const post = (b: unknown = body) => POST(new Request("http://localhost/api/demo/start", { method: "POST", body: JSON.stringify(b) }))

beforeEach(() => {
  createDemoAccount.mockReset().mockResolvedValue({ ok: true, userId: "u1" })
  rateLimitedResponse.mockReset().mockResolvedValue(null)
  delete process.env.DEMO_SIGNUP
  delete process.env.MEPTOR_CLIENT_PROFILE
})
afterEach(() => {
  delete process.env.DEMO_SIGNUP
  delete process.env.MEPTOR_CLIENT_PROFILE
})

describe("POST /api/demo/start", () => {
  it("creates an account by default (public testing sign-up is open)", async () => {
    const res = await post()
    expect(res.status).toBe(201)
    expect(createDemoAccount).toHaveBeenCalledWith(expect.objectContaining({ email: "test@example.com" }))
    // Per-IP and per-email limits are both consulted.
    expect(rateLimitedResponse.mock.calls.map((c) => c[0])).toEqual(["demo-start:ip:203.0.113.7", "demo-start:email:test@example.com"])
  })

  it("is closed with DEMO_SIGNUP=off (the turn-off switch)", async () => {
    process.env.DEMO_SIGNUP = "off"
    const res = await post()
    expect(res.status).toBe(404)
    expect(createDemoAccount).not.toHaveBeenCalled()
  })

  it("rejects the honeypot and any supplied role/organisation field", async () => {
    expect((await post({ ...body, website: "https://spam.example" })).status).toBe(422)
    expect((await post({ ...body, role: "admin" })).status).toBe(422)
    expect((await post({ ...body, organisationId: "00000000-0000-4000-8000-000000000001" })).status).toBe(422)
    expect(createDemoAccount).not.toHaveBeenCalled()
  })

  it("returns 429 when rate limited and 409 for an existing email", async () => {
    rateLimitedResponse.mockResolvedValueOnce(Response.json({ error: "slow down" }, { status: 429 }))
    expect((await post()).status).toBe(429)
    expect(createDemoAccount).not.toHaveBeenCalled()

    createDemoAccount.mockResolvedValueOnce({ ok: false, code: "exists" })
    expect((await post()).status).toBe(409)
  })
})
