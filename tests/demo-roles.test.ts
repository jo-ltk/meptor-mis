import { describe, expect, it } from "vitest"
import { demoRoleEmail, demoSwitcherRole } from "@/lib/demo-roles"

describe("demo role switcher", () => {
  it("is hidden outside demo mode, even for administrators", () => {
    expect(demoSwitcherRole({ dataMode: "live", role: "admin", impersonatedBy: null })).toBeNull()
    expect(demoSwitcherRole({ dataMode: "live", role: "viewer", impersonatedBy: "admin-id" })).toBeNull()
  })

  it("is shown to an administrator on their own account in demo mode", () => {
    expect(demoSwitcherRole({ dataMode: "demo", role: "admin", impersonatedBy: null })).toBe("admin")
  })

  it("is hidden from ordinary non-admin sessions", () => {
    for (const role of ["manager", "employee", "viewer"] as const) expect(demoSwitcherRole({ dataMode: "demo", role, impersonatedBy: null })).toBeNull()
  })

  it("marks the previewed role while an administrator is viewing as another role", () => {
    expect(demoSwitcherRole({ dataMode: "demo", role: "viewer", impersonatedBy: "admin-id" })).toBe("viewer")
  })

  it("only targets the fixed demo accounts", () => {
    expect(demoRoleEmail("employee")).toBe("demo-employee@example.com")
  })
})
