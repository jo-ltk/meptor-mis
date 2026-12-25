import { describe, expect, it } from "vitest"
import { appRoleForOrgRole } from "@/lib/organisation-invitations"
import { assignableOrgRoles, checkDeactivation, checkRemoval, checkRoleChange, isLikelyTestAccount, type MemberFacts } from "@/lib/team/rules"
import { roleMatrix } from "@/lib/team/permission-catalog"
import { can, ROLES } from "@/lib/permissions"

const facts = (over: Partial<MemberFacts> = {}): MemberFacts => ({
  actorRole: "admin",
  actorUserId: "actor",
  targetUserId: "target",
  targetRole: "viewer",
  ownerCount: 1,
  privilegedCount: 2,
  ...over,
})

describe("role assignment (no escalation)", () => {
  it("lets only an owner hand out the owner role", () => {
    expect(assignableOrgRoles("owner")).toContain("owner")
    expect(assignableOrgRoles("admin")).not.toContain("owner")
    expect(assignableOrgRoles("admin")).toEqual(["admin", "manager", "employee", "recruiter", "viewer"])
    for (const r of ["manager", "employee", "recruiter", "viewer", "nonsense"]) expect(assignableOrgRoles(r)).toEqual([])
  })

  it("refuses to promote to a role above the actor's and to change an owner without being one", () => {
    expect(checkRoleChange(facts(), "owner")?.status).toBe(403)
    expect(checkRoleChange(facts({ targetRole: "owner", ownerCount: 2 }), "viewer")?.status).toBe(403)
    expect(checkRoleChange(facts({ actorRole: "owner", targetRole: "viewer" }), "owner")).toBeNull()
  })

  it("refuses to change your own role or to set the role someone already has", () => {
    expect(checkRoleChange(facts({ targetUserId: "actor" }), "viewer")?.status).toBe(403)
    expect(checkRoleChange(facts({ targetRole: "viewer" }), "viewer")?.status).toBe(400)
  })

  it("protects the last owner and the last administrator", () => {
    expect(checkRoleChange(facts({ actorRole: "owner", targetRole: "owner", ownerCount: 1 }), "admin")?.error).toMatch(
      /last organisation owner/,
    )
    expect(checkRoleChange(facts({ targetRole: "admin", privilegedCount: 1 }), "viewer")?.error).toMatch(/last administrator/)
    expect(checkRoleChange(facts({ targetRole: "admin", privilegedCount: 2 }), "viewer")).toBeNull()
  })
})

describe("removal and deactivation", () => {
  it("refuses removing yourself, an owner (unless owner), and the last administrator", () => {
    expect(checkRemoval(facts({ targetUserId: "actor" }))?.status).toBe(403)
    expect(checkRemoval(facts({ targetRole: "owner", ownerCount: 2 }))?.status).toBe(403)
    expect(checkRemoval(facts({ actorRole: "owner", targetRole: "owner", ownerCount: 1 }))?.error).toMatch(/last organisation owner/)
    expect(checkRemoval(facts({ targetRole: "admin", privilegedCount: 1 }))?.error).toMatch(/last administrator/)
    expect(checkRemoval(facts())).toBeNull()
  })

  it("deactivates only people who belong to no other organisation, and never the last active administrator", () => {
    const base = { ...facts(), activePrivilegedCount: 2, organisationCount: 1 }
    expect(checkDeactivation(base)).toBeNull()
    expect(checkDeactivation({ ...base, organisationCount: 2 })?.status).toBe(409)
    expect(checkDeactivation({ ...base, targetUserId: "actor" })?.status).toBe(403)
    expect(checkDeactivation({ ...base, targetRole: "admin", activePrivilegedCount: 1 })?.error).toMatch(/active administrator/)
  })
})

describe("one role model", () => {
  it("maps organisation roles onto the existing application roles and nothing new", () => {
    expect(appRoleForOrgRole("owner")).toBe("admin")
    for (const r of ["admin", "manager", "employee", "viewer"] as const) expect(appRoleForOrgRole(r)).toBe(r)
  })

  it("the role reference lists exactly what can() grants", () => {
    expect(roleMatrix().map((m) => m.role)).toEqual([...ROLES])
    const admin = roleMatrix().find((m) => m.role === "admin")!
    expect(admin.groups.flatMap((g) => g.granted)).toContain("Manage team members and roles")
    const employee = roleMatrix().find((m) => m.role === "employee")!
    expect(employee.groups.flatMap((g) => g.granted)).not.toContain("Manage team members and roles")
    expect(can("employee", "users:manage")).toBe(false)
  })
})

describe("role change never escalates by default", () => {
  it("refuses an admin granting owner and a member re-granting the role they already have", () => {
    expect(checkRoleChange(facts({ actorRole: "admin", targetRole: "viewer" }), "owner")?.status).toBe(403)
    expect(checkRoleChange(facts({ targetRole: "viewer" }), "viewer")?.status).toBe(400)
    expect(checkRoleChange(facts({ actorRole: "manager" }), "viewer")?.status).toBe(403)
  })
})

describe("test-account labelling", () => {
  it("flags reserved test domains and qa/test local parts only", () => {
    for (const e of ["qa1@meptor.in", "test.user@acme.com", "joel+test@gmail.com", "someone@example.com", "x@demo.test"])
      expect(isLikelyTestAccount(e), e).toBe(true)
    for (const e of ["joel@meptor.in", "testimony@acme.com", "quality@acme.com", "anna.qa@acme.com", "bad-email"])
      expect(isLikelyTestAccount(e), e).toBe(false)
  })
})
