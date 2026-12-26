import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("@/db", () => ({ getDb: () => ({}) }))

import { assertAdminCallAllowed, AdminGuardError } from "@/lib/admin-tenant-guard"

const ORG_A = "11111111-1111-4111-8111-111111111111"
// Membership oracle: user "a1", "a2" belong to org A; "b1" belongs to another organisation only.
const isMember = async (u: string, org: string) => org === ORG_A && ["a1", "a2"].includes(u)
const call = (path: string, over: Record<string, unknown> = {}, target = { role: "employee", email: "a2@example.com", organisations: 1 }) =>
  assertAdminCallAllowed(
    { path, body: { userId: "a2" }, callerId: "a1", callerActiveOrganisationId: ORG_A, callerOrgRole: "admin", ...over },
    isMember,
    async () => target,
  )

describe("admin-plugin tenant guard (cross-tenant account takeover regression)", () => {
  it("lets an administrator act on people in the same organisation", async () => {
    for (const p of [
      "/admin/set-role",
      "/admin/ban-user",
      "/admin/unban-user",
      "/admin/set-user-password",
      "/admin/revoke-user-sessions",
      "/admin/impersonate-user",
    ])
      await expect(call(p)).resolves.toBeUndefined()
  })

  it("refuses every user-targeted action on a user of another organisation", async () => {
    for (const p of [
      "/admin/set-role",
      "/admin/ban-user",
      "/admin/unban-user",
      "/admin/set-user-password",
      "/admin/remove-user",
      "/admin/update-user",
      "/admin/list-user-sessions",
      "/admin/revoke-user-session",
      "/admin/revoke-user-sessions",
      "/admin/impersonate-user",
    ])
      await expect(call(p, { body: { userId: "b1" } })).rejects.toMatchObject({ status: 403 })
    await expect(call("/admin/get-user", { body: undefined, query: { id: "b1" } })).rejects.toMatchObject({ status: 403 })
  })

  it("refuses the platform-wide user listing and unknown admin endpoints", async () => {
    await expect(call("/admin/list-users", { body: undefined })).rejects.toBeInstanceOf(AdminGuardError)
    await expect(call("/admin/something-new")).rejects.toMatchObject({ status: 403 })
  })

  it("fails closed without a caller, a target or a known organisation", async () => {
    await expect(call("/admin/set-role", { callerId: null })).rejects.toMatchObject({ status: 401 })
    await expect(call("/admin/set-role", { body: {} })).rejects.toMatchObject({ status: 400 })
    await expect(call("/admin/set-role", { callerActiveOrganisationId: null })).rejects.toMatchObject({ status: 403 })
  })

  it("looks only at the user the endpoint will act on, never at a second id in the request", async () => {
    for (const userId of [["b1"], ["a2"], { id: "b1" }, " a2", "", undefined])
      await expect(call("/admin/set-user-password", { body: { userId }, query: { userId: "a1", id: "a1" } })).rejects.toMatchObject({ status: 400 })
    await expect(call("/admin/get-user", { body: { userId: "a1" }, query: { id: "b1", userId: "a1" } })).rejects.toMatchObject({ status: 403 })
    await expect(call("/admin/get-user", { body: undefined, query: { id: "a2" } })).resolves.toBeUndefined()
  })

  it("needs the owner or administrator role in this organisation, protects owners, and people who work elsewhere too", async () => {
    for (const callerOrgRole of ["viewer", "employee", "manager", null])
      await expect(call("/admin/set-user-password", { callerOrgRole })).rejects.toMatchObject({ status: 403 })
    const owner = { role: "owner", email: "a2@example.com", organisations: 1 }
    await expect(call("/admin/set-user-password", {}, owner)).rejects.toMatchObject({ status: 403 })
    await expect(call("/admin/set-user-password", { callerOrgRole: "owner" }, owner)).resolves.toBeUndefined()
    await expect(call("/admin/ban-user", { callerOrgRole: "owner" }, { role: "employee", email: "a2@example.com", organisations: 2 })).rejects.toMatchObject({ status: 403 })
  })

  it("never touches a role preview account, and gives nobody such an address", async () => {
    const preview = { role: "manager", email: `preview-manager-${ORG_A}@example.com`, organisations: 1 }
    for (const p of ["/admin/set-user-password", "/admin/update-user", "/admin/impersonate-user"])
      await expect(call(p, { callerOrgRole: "owner" }, preview)).rejects.toMatchObject({ status: 403 })
    for (const email of ["preview-x@example.com", " Preview-X@Example.com ", ["preview-x@example.com"]])
      for (const userId of ["a1", "a2"])
        await expect(call("/admin/update-user", { body: { userId, data: { email } } })).rejects.toMatchObject({ status: 400 })
    await expect(call("/admin/update-user", { body: { userId: "a2", data: { name: "New name" } } })).resolves.toBeUndefined()
  })

  it("refuses a caller who is no longer a member of the organisation they claim", async () => {
    await expect(call("/admin/set-role", { callerId: "b1" })).rejects.toMatchObject({ status: 403 })
  })

  it("refuses HTTP create-user (it bypasses invitations) unless the test-only flag is set", async () => {
    const prev = process.env.E2E_ALLOW_HTTP_CREATE_USER
    const prevEnv = process.env.MIS_ENVIRONMENT
    try {
      delete process.env.E2E_ALLOW_HTTP_CREATE_USER
      await expect(call("/admin/create-user", { callerId: null, viaHttp: true })).rejects.toMatchObject({ status: 403 })
      process.env.E2E_ALLOW_HTTP_CREATE_USER = "1"
      delete process.env.MIS_ENVIRONMENT // flag alone (e.g. leaked into production) is not enough
      await expect(call("/admin/create-user", { callerId: null, viaHttp: true })).rejects.toMatchObject({ status: 403 })
      process.env.MIS_ENVIRONMENT = "e2e"
      await expect(call("/admin/create-user", { callerId: null, viaHttp: true })).resolves.toBeUndefined()
    } finally {
      if (prevEnv === undefined) delete process.env.MIS_ENVIRONMENT
      else process.env.MIS_ENVIRONMENT = prevEnv
      if (prev === undefined) delete process.env.E2E_ALLOW_HTTP_CREATE_USER
      else process.env.E2E_ALLOW_HTTP_CREATE_USER = prev
    }
  })

  it("still allows server-side creating a sign-in and ignores non-admin paths", async () => {
    await expect(call("/admin/create-user", { body: { email: "x@example.com" }, callerId: null })).resolves.toBeUndefined()
    await expect(call("/sign-in/email", { callerId: null })).resolves.toBeUndefined()
  })
})
