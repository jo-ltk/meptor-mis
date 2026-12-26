import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ removed: 0, createOrg: vi.fn(), audit: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("@/db/bootstrap", () => ({ ensureDatabase: async () => {} }))
vi.mock("@/db", () => ({
  getAuthDb: () => ({
    select: () => ({ from: async () => [{ n: 0 }] }),
    delete: () => ({ where: async () => void h.removed++ }),
  }),
}))
vi.mock("@/lib/auth", () => ({ getAuth: () => ({ api: { createUser: async () => ({ user: { id: "u1", email: "a@example.com" } }) } }) }))
vi.mock("@/lib/audit", () => ({ audit: h.audit }))
vi.mock("@/lib/organisation-context", () => ({ createOrganisationForUser: h.createOrg, OrganisationConflictError: class extends Error {} }))

import { createInitialAdmin } from "@/app/(app)/setup/actions"
import { OrganisationConflictError } from "@/lib/organisation-context"

const input = { token: "setup-token", name: "First Admin", email: "a@example.com", password: "long-enough-password" }

describe("first administrator setup", () => {
  beforeEach(() => {
    vi.stubEnv("SETUP_TOKEN", "setup-token")
    vi.spyOn(console, "error").mockImplementation(() => {})
    h.removed = 0
    h.createOrg.mockReset().mockResolvedValue({ organisationId: "o1" })
    h.audit.mockReset().mockResolvedValue(undefined)
  })

  it("removes the account when a later step fails, so setup can run again", async () => {
    h.audit.mockRejectedValueOnce(new Error("connection lost"))
    expect((await createInitialAdmin(input)).ok).toBe(false)
    expect(h.removed).toBe(1)
  })

  it("the next try works although the first one took the organisation address", async () => {
    h.createOrg.mockRejectedValueOnce(new OrganisationConflictError())
    expect(await createInitialAdmin(input)).toEqual({ ok: true })
    expect(h.createOrg.mock.calls[1]![0].slug).toMatch(/^primary-[0-9a-f]{6}$/)
    expect(h.removed).toBe(0)
  })

  it("is the only thing its public actions offer", async () => {
    expect(Object.keys(await import("@/app/(app)/setup/actions"))).toEqual(["createInitialAdmin"])
  })
})
