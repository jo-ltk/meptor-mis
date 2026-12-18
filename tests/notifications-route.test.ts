import { beforeEach, describe, expect, it, vi } from "vitest"

// GET /api/notifications takes no request argument, so without connection() `next build` tries to prerender it and the
// session's headers() read rejects after the prerender ends ("[api] unhandled error ... headers() rejects" in the build log).
const calls: string[] = []
vi.mock("server-only", () => ({}))
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  connection: async () => void calls.push("connection"),
}))
vi.mock("@/lib/session", () => ({
  SessionEndedError: class SessionEndedError extends Error {
    name = "SessionEndedError"
  },
  getCurrentUser: async () => {
    calls.push("session")
    return null
  },
}))
vi.mock("@/lib/api", () => ({
  apiError: (e: Error) => Response.json({ error: e.name }, { status: e.name === "SessionEndedError" ? 401 : 500 }),
}))
vi.mock("@/lib/notifications/service", () => ({ notificationsFor: async () => [] }))

describe("GET /api/notifications", () => {
  beforeEach(() => void (calls.length = 0))

  it("opts out of prerendering before it reads the session", async () => {
    const { GET } = await import("@/app/api/notifications/route")
    const res = await GET()
    expect(calls).toEqual(["connection", "session"])
    expect(res.status).toBe(401)
  })
})
