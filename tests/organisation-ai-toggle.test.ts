/**
 * PATCH /api/organisations/current — the AI assistant switch (aiEnabled).
 * Only org:settings:manage (owner/admin) may flip it; the write is an upsert that must
 * come back with a row, never a silent success.
 */
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const requirePermission = vi.fn()
const audit = vi.fn(async () => {})
const upserts: { values: Record<string, unknown>; set: Record<string, unknown> }[] = []
let returningRows: { organisationId: string }[] = [{ organisationId: "org-1" }]

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))
vi.mock("@/lib/organisation-permissions", () => ({ requireOrganisationPermission: (...a: unknown[]) => requirePermission(...a) }))
vi.mock("@/lib/audit", () => ({ audit: (...a: unknown[]) => audit(...(a as [])) }))
vi.mock("@/lib/session", () => ({
  PermissionError: class extends Error {},
  SessionEndedError: class extends Error {},
}))
vi.mock("@/lib/organisation-context", () => ({
  withOrganisationContext: async (_userId: string, _orgId: string, fn: (tx: unknown) => unknown) =>
    fn({
      insert: () => ({
        values: (values: Record<string, unknown>) => ({
          onConflictDoUpdate: ({ set }: { set: Record<string, unknown> }) => {
            upserts.push({ values, set })
            return { returning: async () => returningRows }
          },
        }),
      }),
      update: () => ({ set: () => ({ where: async () => [] }) }),
    }),
}))

import { PATCH } from "@/app/api/organisations/current/route"
import { PermissionError } from "@/lib/session"

const patch = (body: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/organisations/current", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  )

describe("PATCH /api/organisations/current aiEnabled", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    upserts.length = 0
    returningRows = [{ organisationId: "org-1" }]
    requirePermission.mockResolvedValue({
      user: { id: "user-1", email: "admin@example.com" },
      membership: { organisationId: "org-1", role: "admin" },
    })
  })

  it("requires org:settings:manage and upserts the switch for the verified organisation", async () => {
    const res = await patch({ aiEnabled: true })
    expect(res.status).toBe(200)
    expect(requirePermission).toHaveBeenCalledWith("org:settings:manage")
    expect(upserts).toHaveLength(1)
    expect(upserts[0].values).toMatchObject({ organisationId: "org-1", aiEnabled: true })
    expect(upserts[0].set).toMatchObject({ aiEnabled: true })
  })

  it("refuses a member without org:settings:manage and writes nothing", async () => {
    requirePermission.mockRejectedValue(new PermissionError("You do not have permission to perform this action in this organisation."))
    const res = await patch({ aiEnabled: true })
    expect(res.status).toBe(403)
    expect(upserts).toHaveLength(0)
  })

  it("rejects a non-boolean aiEnabled instead of silently ignoring it", async () => {
    const res = await patch({ aiEnabled: "yes" })
    expect(res.status).toBe(400)
    expect(upserts).toHaveLength(0)
  })

  it("does not report success when the write comes back with no row (RLS refused it)", async () => {
    returningRows = []
    const res = await patch({ aiEnabled: true })
    expect(res.status).toBe(500)
  })
})
