/**
 * Forced two-step verification enrolment for organisation owners/admins: the pure decision
 * rules and the dashboard paths that must stay reachable (enrolment itself, onboarding,
 * invitation acceptance) so nobody is trapped. Sign-out and /api/auth/* are outside the
 * dashboard layout and are never gated.
 */
import { describe, expect, it } from "vitest"
import {
  TWO_FACTOR_ENROLMENT_PATH,
  decideTwoFactorEnrolment,
  isTwoFactorExemptPath,
  twoFactorEnforcementEnabled,
  twoFactorLoginChallengeEnabled,
  type TwoFactorEnrolmentFacts,
} from "@/lib/two-factor-enrolment"

const candidate: TwoFactorEnrolmentFacts = {
  orgRole: "owner",
  twoFactorEnabled: false,
  impersonatedBy: null,
  isDemoWorkspace: false,
  onboardingInProgress: false,
  hasPasswordCredential: true,
  enforcementEnabled: true,
}

describe("decideTwoFactorEnrolment", () => {
  it.each(["owner", "admin"])("requires enrolment for an unenrolled organisation %s", (orgRole) => {
    expect(decideTwoFactorEnrolment({ ...candidate, orgRole })).toEqual({ required: true, reason: "required" })
  })

  it.each(["manager", "employee", "viewer", null, undefined, ""])(
    "never gates org role %s (staff and no-organisation users)",
    (orgRole) => {
      expect(decideTwoFactorEnrolment({ ...candidate, orgRole }).required).toBe(false)
    },
  )

  it("does not gate an owner/admin who already enabled two-step verification", () => {
    expect(decideTwoFactorEnrolment({ ...candidate, twoFactorEnabled: true })).toEqual({ required: false, reason: "already-enabled" })
  })

  it("does not gate role-preview (impersonation) sessions", () => {
    expect(decideTwoFactorEnrolment({ ...candidate, impersonatedBy: "admin-1" })).toEqual({ required: false, reason: "impersonated" })
  })

  it("does not gate demo workspaces", () => {
    expect(decideTwoFactorEnrolment({ ...candidate, isDemoWorkspace: true })).toEqual({ required: false, reason: "demo-workspace" })
  })

  it("does not gate while onboarding is still in progress", () => {
    expect(decideTwoFactorEnrolment({ ...candidate, onboardingInProgress: true })).toEqual({
      required: false,
      reason: "onboarding-in-progress",
    })
  })

  it("does not gate accounts with no password credential (enrolment could never complete)", () => {
    expect(decideTwoFactorEnrolment({ ...candidate, hasPasswordCredential: false })).toEqual({
      required: false,
      reason: "no-password-credential",
    })
  })

  it("gates when the exemption facts are unknown but the cheap facts say candidate", () => {
    // The server resolver fills the exemption facts in; the pure rule must not silently
    // exempt just because they were omitted.
    const { isDemoWorkspace, onboardingInProgress, hasPasswordCredential, ...cheap } = candidate
    void isDemoWorkspace
    void onboardingInProgress
    void hasPasswordCredential
    expect(decideTwoFactorEnrolment(cheap).required).toBe(true)
  })

  it("does not gate when enforcement is off", () => {
    expect(decideTwoFactorEnrolment({ ...candidate, enforcementEnabled: false })).toEqual({ required: false, reason: "enforcement-off" })
  })
})

describe("twoFactorLoginChallengeEnabled", () => {
  // Off completely per owner (2026-12-19): no code prompt at sign-in for anyone,
  // including already-enrolled accounts, in every environment.
  it("is off by default in every environment, including production", () => {
    expect(twoFactorLoginChallengeEnabled({ NODE_ENV: "production" })).toBe(false)
    expect(twoFactorLoginChallengeEnabled({ NODE_ENV: "development" })).toBe(false)
    expect(twoFactorLoginChallengeEnabled({})).toBe(false)
    expect(twoFactorLoginChallengeEnabled({ TWO_FACTOR_LOGIN_CHALLENGE: "off" })).toBe(false)
    expect(twoFactorLoginChallengeEnabled({ TWO_FACTOR_LOGIN_CHALLENGE: "nonsense" })).toBe(false)
  })

  it("re-enables only with TWO_FACTOR_LOGIN_CHALLENGE=on", () => {
    expect(twoFactorLoginChallengeEnabled({ TWO_FACTOR_LOGIN_CHALLENGE: "on" })).toBe(true)
    expect(twoFactorLoginChallengeEnabled({ TWO_FACTOR_LOGIN_CHALLENGE: " ON " })).toBe(true)
  })
})

describe("twoFactorEnforcementEnabled", () => {
  // Temporarily off by default per owner (2026-12-19), including production.
  it("is off by default in every environment, including production", () => {
    expect(twoFactorEnforcementEnabled({ NODE_ENV: "production" })).toBe(false)
    expect(twoFactorEnforcementEnabled({ NODE_ENV: "development" })).toBe(false)
    expect(twoFactorEnforcementEnabled({ NODE_ENV: "test" })).toBe(false)
    expect(twoFactorEnforcementEnabled({})).toBe(false)
  })

  it("re-enables only with the login challenge on plus ORG_ADMIN_2FA_ENFORCEMENT=on (or REQUIRE_ADMIN_2FA=on)", () => {
    const challenge = { TWO_FACTOR_LOGIN_CHALLENGE: "on" }
    expect(twoFactorEnforcementEnabled({ ...challenge, NODE_ENV: "production", ORG_ADMIN_2FA_ENFORCEMENT: "on" })).toBe(true)
    expect(twoFactorEnforcementEnabled({ ...challenge, NODE_ENV: "development", ORG_ADMIN_2FA_ENFORCEMENT: " ON " })).toBe(true)
    expect(twoFactorEnforcementEnabled({ ...challenge, NODE_ENV: "production", REQUIRE_ADMIN_2FA: "on" })).toBe(true)
    expect(twoFactorEnforcementEnabled({ ...challenge, NODE_ENV: "production", ORG_ADMIN_2FA_ENFORCEMENT: "off" })).toBe(false)
    expect(twoFactorEnforcementEnabled({ ...challenge, NODE_ENV: "production", ORG_ADMIN_2FA_ENFORCEMENT: "nonsense" })).toBe(false)
    // Gate alone can never lock people out while enrolment endpoints do not exist.
    expect(twoFactorEnforcementEnabled({ NODE_ENV: "production", ORG_ADMIN_2FA_ENFORCEMENT: "on" })).toBe(false)
  })
})

describe("isTwoFactorExemptPath", () => {
  it.each([
    TWO_FACTOR_ENROLMENT_PATH,
    `${TWO_FACTOR_ENROLMENT_PATH}/`,
    `${TWO_FACTOR_ENROLMENT_PATH}.rsc`,
    `${TWO_FACTOR_ENROLMENT_PATH}.segments/_tree.segment.rsc`,
    "/dashboard/onboarding",
    "/dashboard/invitations/accept",
  ])("keeps %s reachable for a gated owner/admin", (path) => {
    expect(isTwoFactorExemptPath(path)).toBe(true)
  })

  it.each([
    "/dashboard",
    "/dashboard/leads",
    "/dashboard/admin/users",
    "/dashboard/account",
    "/dashboard/account/securityx",
    "/dashboard/onboardingx",
    "/dashboard/invitations",
    "/login",
    null,
    undefined,
    "",
  ])("gates %s", (path) => {
    expect(isTwoFactorExemptPath(path)).toBe(false)
  })
})
