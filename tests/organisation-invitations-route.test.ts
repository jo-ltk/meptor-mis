import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const createInvite = vi.fn()
vi.mock("@/lib/organisation-permissions", () => ({
  requireOrganisationPermission: async () => ({
    user: { id: "u1", email: "a@example.com" },
    membership: { organisationId: "o1", role: "admin", name: "Org" },
  }),
}))
vi.mock("@/lib/rate-limit", () => ({ rateLimitedResponse: async () => null }))
vi.mock("@/lib/organisation-context", () => ({
  withActiveOrganisationContext: async (_u: string, _o: string, fn: (tx: unknown) => unknown) => fn({}),
}))
vi.mock("@/lib/licence/enforcement", () => ({ assertSeatAvailable: async () => undefined }))
vi.mock("@/lib/email", () => ({ EmailNotConfiguredError: class extends Error {}, sendEmail: async () => undefined }))
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }))
vi.mock("@/lib/session", () => ({ PermissionError: class extends Error {}, SessionEndedError: class extends Error {} }))
vi.mock("@/lib/organisation-invitations", async (orig) => ({
  ...(await orig<typeof import("@/lib/organisation-invitations")>()),
  createOrganisationInvitation: (...a: unknown[]) => createInvite(...a),
}))

import { POST } from "@/app/api/organisations/current/invitations/route"

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/organisations/current/invitations", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  )

describe("POST /api/organisations/current/invitations validation", () => {
  beforeEach(() => createInvite.mockReset())

  it("returns 400 for an invalid role and never touches the database", async () => {
    for (const role of ["superuser", "platform-admin", 3]) {
      const res = await post({ email: "x@example.com", role })
      expect(res.status).toBe(400)
    }
    expect(createInvite).not.toHaveBeenCalled()
  })

  it("returns 400 for a bad e-mail or malformed JSON", async () => {
    expect((await post({ email: "nope", role: "viewer" })).status).toBe(400)
    expect((await post("{not json")).status).toBe(400)
  })

  it("returns 409 when the database reports a duplicate and 201 on success", async () => {
    createInvite.mockResolvedValueOnce({ conflict: "An active invitation already exists for this email." })
    expect((await post({ email: "x@example.com", role: "viewer" })).status).toBe(409)
    createInvite.mockResolvedValueOnce({
      created: { id: "i1", email: "x@example.com", role: "manager", status: "pending", expiresAt: new Date() },
    })
    expect((await post({ email: "x@example.com", role: "manager" })).status).toBe(201)
  })
})
