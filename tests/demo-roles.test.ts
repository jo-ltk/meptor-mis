import { describe, expect, it } from "vitest"
import { demoRoleEmail, demoSwitcherRole } from "@/lib/demo-roles"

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

  it("only targets the fixed preview accounts", () => {
    expect(demoRoleEmail("employee")).toBe("preview-employee@example.com")
  })
})
