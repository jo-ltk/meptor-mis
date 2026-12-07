import { describe, expect, it } from "vitest"
import { canOrg, isOrgRole, ORG_PERMISSIONS, ORG_ROLES } from "@/lib/organisation-permissions"
import { normalizeOrganisationSlug } from "@/lib/organisation-context"

describe("organisation RBAC", () => {
  it("recognises valid organisation roles", () => {
    for (const role of ORG_ROLES) {
      expect(isOrgRole(role)).toBe(true)
    }
    expect(isOrgRole("superadmin")).toBe(false)
    expect(isOrgRole(null)).toBe(false)
    expect(isOrgRole(undefined)).toBe(false)
  })

  it("grants owner all organisation permissions", () => {
    for (const perm of ORG_PERMISSIONS) {
      expect(canOrg("owner", perm)).toBe(true)
    }
  })

  it("grants admin management permissions except org:delete", () => {
    expect(canOrg("admin", "org:settings:manage")).toBe(true)
    expect(canOrg("admin", "org:members:manage")).toBe(true)
    expect(canOrg("admin", "org:invitations:manage")).toBe(true)
    expect(canOrg("admin", "org:delete")).toBe(false)
  })

  it("restricts manager, employee, and viewer from org administration", () => {
    for (const role of ["manager", "employee", "viewer"] as const) {
      expect(canOrg(role, "org:settings:manage")).toBe(false)
      expect(canOrg(role, "org:members:manage")).toBe(false)
      expect(canOrg(role, "org:invitations:manage")).toBe(false)
      expect(canOrg(role, "org:delete")).toBe(false)
    }
    expect(canOrg("manager", "bd:finance")).toBe(true)
    expect(canOrg("employee", "bd:assigned:write")).toBe(true)
    expect(canOrg("employee", "reports:view")).toBe(false)
    expect(canOrg("viewer", "reports:view")).toBe(true)
    expect(canOrg("viewer", "bd:manage")).toBe(false)
  })

  it("shows members and invitations only to roles with their existing organisation permissions", () => {
    expect(canOrg("owner", "org:members:view")).toBe(true)
    expect(canOrg("admin", "org:members:view")).toBe(true)
    expect(canOrg("manager", "org:members:view")).toBe(true)
    expect(canOrg("employee", "org:members:view")).toBe(false)
    expect(canOrg("viewer", "org:members:view")).toBe(false)
    expect(canOrg("owner", "org:invitations:manage")).toBe(true)
    expect(canOrg("admin", "org:invitations:manage")).toBe(true)
    expect(canOrg("manager", "org:invitations:manage")).toBe(false)
    expect(canOrg("employee", "org:invitations:manage")).toBe(false)
    expect(canOrg("viewer", "org:invitations:manage")).toBe(false)
    expect(canOrg("viewer", "org:view")).toBe(true)
  })

  it("normalizes organisation slugs safely", () => {
    expect(normalizeOrganisationSlug("  Acme Consulting Pvt. Ltd.  ")).toBe("acme-consulting-pvt-ltd")
    expect(normalizeOrganisationSlug("---My_Org---")).toBe("my-org")
  })
})
