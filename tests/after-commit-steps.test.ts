import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const ORG = "00000000-0000-4000-8000-000000000001"
const h = vi.hoisted(() => ({ transactions: 0 }))
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/audit", () => ({ audit: async () => {} }))
vi.mock("@/lib/temporary-password", () => ({ hasTemporaryPassword: async () => false }))
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => ({ id: "u1", email: "a@example.com", sessionId: "s1" }) }))
vi.mock("@/db/rls", () => ({
  withUserContext: async () => {
    throw new Error("settings step failed")
  },
}))
vi.mock("@/db", () => ({
  getDb: () => ({
    execute: async () => [{ organisation_id: ORG, role: "viewer" }],
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      if (h.transactions++ > 0) throw new Error("settings step failed")
      return fn({ execute: async () => [{ organisation_id: ORG, slug: "acme", name: "Acme", is_default: true }] })
    },
  }),
  getAuthDb: () => ({ update: () => ({ set: () => ({ where: async () => Promise.reject(new Error("pool is full")) }) }) }),
  firstAnswer: (work: Promise<unknown>) => work,
}))

import { POST as accept } from "@/app/api/organisations/invitations/accept/route"
import { createOrganisationForUser } from "@/lib/organisation-context"

describe("a failed step after the record is saved", () => {
  beforeEach(() => {
    h.transactions = 0
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("accepting an invitation still answers ok", async () => {
    const res = await accept(new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify({ token: "t" }) }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, organisationId: ORG })
  })

  it("creating an organisation still returns it", async () => {
    expect(await createOrganisationForUser({ userId: "u1", sessionId: "s1", name: "Acme" })).toMatchObject({ organisationId: ORG, role: "owner" })
  })
})
