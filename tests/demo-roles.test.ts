import { describe, expect, it } from "vitest"
import { demoRoleEmail, demoSwitcherRole, isPreviewEmail } from "@/lib/demo-roles"

describe("role preview switcher", () => {
  it("is shown to an administrator on their own account", () => {
    expect(demoSwitcherRole({ role: "admin", impersonatedBy: null })).toBe("admin")
  })

  it("is hidden from ordinary non-admin sessions", () => {
    for (const role of ["manager", "employee", "viewer"] as const) expect(demoSwitcherRole({ role, impersonatedBy: null })).toBeNull()
  })

  it("marks the previewed role while an administrator is viewing as another role", () => {
    expect(demoSwitcherRole({ role: "viewer", impersonatedBy: "admin-id" })).toBe("viewer")
  })

  it("uses one preview account per role per organisation", () => {
    const org = "11111111-1111-1111-1111-111111111111"
    expect(demoRoleEmail("employee", org)).toBe(`preview-employee-${org}@example.com`)
    expect(demoRoleEmail("employee", org)).not.toBe(demoRoleEmail("employee", "22222222-2222-2222-2222-222222222222"))
  })

  it("recognises preview accounts so they stay out of team lists and seat counts", () => {
    expect(isPreviewEmail(demoRoleEmail("viewer", "11111111-1111-1111-1111-111111111111"))).toBe(true)
    expect(isPreviewEmail("anna@company.com")).toBe(false)
    expect(isPreviewEmail("preview@company.com")).toBe(false)
  })
})
