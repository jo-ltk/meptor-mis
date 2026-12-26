import { describe, expect, it } from "vitest"
import { invitationDisplayStatus, normaliseInvitationEmail, parseInvitationRole } from "@/lib/organisation-invitations"
import { isOrgRole } from "@/lib/organisation-roles"

describe("organisation invitation roles and display states", () => {
  it("accepts only defined organisation roles", () => {
    for (const role of ["owner", "admin", "manager", "employee", "viewer"]) {
      expect(isOrgRole(role)).toBe(true)
    }
    for (const role of ["platform-admin", "invalid", null, undefined]) {
      expect(isOrgRole(role)).toBe(false)
    }
  })

  it("defaults a missing role to viewer but rejects an invalid one (HTTP 400 in the route)", () => {
    expect(parseInvitationRole(undefined)).toEqual({ ok: true, role: "viewer" })
    expect(parseInvitationRole("manager")).toEqual({ ok: true, role: "manager" })
    for (const bad of ["superuser", "platform-admin", 7, {}, ["admin"]]) {
      expect(parseInvitationRole(bad)).toEqual({ ok: false })
    }
  })

  it("normalises and validates the e-mail address", () => {
    expect(normaliseInvitationEmail("  New.Person@Example.COM ")).toBe("new.person@example.com")
    for (const bad of ["", "no-at", "a@b", 5, null]) expect(normaliseInvitationEmail(bad)).toBeNull()
  })

  it("displays unaccepted expired invitations as expired without rewriting terminal states", () => {
    const now = new Date("2026-12-07T00:00:00.000Z")
    expect(invitationDisplayStatus("pending", new Date("2026-12-06T23:59:59.000Z"), now)).toBe("expired")
    expect(invitationDisplayStatus("pending", now, now)).toBe("expired")
    expect(invitationDisplayStatus("pending", new Date("2026-12-07T00:00:01.000Z"), now)).toBe("pending")
    expect(invitationDisplayStatus("accepted", new Date("2026-12-06T00:00:00.000Z"), now)).toBe("accepted")
    expect(invitationDisplayStatus("revoked", new Date("2026-12-06T00:00:00.000Z"), now)).toBe("revoked")
  })
})
