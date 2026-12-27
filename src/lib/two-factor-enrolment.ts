/**
 * Forced two-step verification (TOTP) enrolment for organisation owners and administrators.
 *
 * Pure decision rules only (no server imports) so they can be unit tested; the server-side
 * resolver that gathers the facts (demo licence, onboarding state, password credential) is
 * src/lib/two-factor-enrolment-server.ts, and the gates that act on the decision are the
 * dashboard layout, requirePage/requirePermission (src/lib/session.ts) and
 * requireOrganisationPage/requireOrganisationPermission (src/lib/organisation-permissions.ts).
 *
 * Who is gated: a signed-in user whose role in the ACTIVE organisation is `owner` or `admin`
 * and who has not enabled two-step verification. The active organisation is what decides,
 * because that is where the privilege is exercised: permissions already follow the active
 * membership, and switching into an organisation where the user is owner/admin gates them
 * there. A platform administrator with no owner/admin membership is not gated here (the
 * platform panel keeps its own production gate in src/lib/platform-admin.ts, and Account ->
 * Security stays reachable for them to enrol).
 *
 * Who is never gated, and why:
 *  - manager/employee/viewer staff, and users with no organisation (nothing to protect yet;
 *    they go through onboarding first, and the gate applies once they own/administer an
 *    organisation whose setup is complete).
 *  - role-preview (impersonation) sessions: enrolment would act on the preview account.
 *  - demo workspaces (DEMO- licence): a trial owner must not be forced through authenticator
 *    setup to evaluate the product. A converted workspace gets a customer licence and is
 *    gated from then on.
 *  - an organisation still in onboarding: finish setup first; the dashboard home already
 *    sends administrators back to the wizard while setup is in progress, and the gate
 *    applies immediately after completion.
 *  - accounts with no password credential (for example Google-only sign-in): Better Auth's
 *    enrolment endpoint requires the current password, so gating them would be a permanent
 *    lockout with no way through. They are exempt until a password exists (the security
 *    page tells them how to set one); this is a known gap, not a silent bypass for accounts
 *    that do have a password.
 *
 * TODO(owner, 2026-12-19): two-step verification is OFF completely per the owner's
 * instruction: no mandatory enrolment gate and no authenticator code prompt at sign-in,
 * including for accounts that already enrolled. Enrolment data (the two_factor table and
 * user.two_factor_enabled) is left intact. To re-enable the sign-in code prompt, set
 * TWO_FACTOR_LOGIN_CHALLENGE=on and redeploy; to also restore the mandatory gate, set
 * ORG_ADMIN_2FA_ENFORCEMENT=on (alias: REQUIRE_ADMIN_2FA=on).
 */
import { serverEnv } from "@/config/server"
import type { OrgRole } from "@/lib/organisation-roles"

/** The enrolment page: the existing Account -> Security screen, which already runs the full TOTP setup. */
export const TWO_FACTOR_ENROLMENT_PATH = "/dashboard/account/security"

export const TWO_FACTOR_REQUIRED_MESSAGE =
  "Two-step verification is required for organisation owners and administrators. Enable it under Account → Security first."

/**
 * Whether sign-in asks enrolled accounts for an authenticator code. OFF by default in
 * every environment (owner, 2026-12-19): src/lib/auth.ts only registers Better Auth's
 * twoFactor plugin when this is on, so password (and Google) sign-in completes with no
 * code prompt and the /two-factor/* endpoints do not exist. Re-enable with
 * TWO_FACTOR_LOGIN_CHALLENGE=on and a redeploy; existing enrolments work again as-is.
 */
export function twoFactorLoginChallengeEnabled(env: Record<string, string | undefined> = serverEnv): boolean {
  return env.TWO_FACTOR_LOGIN_CHALLENGE?.trim().toLowerCase() === "on"
}

export function twoFactorEnforcementEnabled(env: Record<string, string | undefined> = serverEnv): boolean {
  // Temporarily opt-in only (see TODO above): default off in every environment,
  // including production. The gate can never apply while the login challenge is off,
  // because the enrolment endpoints it sends people to would not exist.
  if (!twoFactorLoginChallengeEnabled(env)) return false
  const override = (env.ORG_ADMIN_2FA_ENFORCEMENT ?? env.REQUIRE_ADMIN_2FA)?.trim().toLowerCase()
  return override === "on"
}

export type TwoFactorEnrolmentFacts = {
  /** Role in the active organisation; null/undefined when there is no active membership. */
  orgRole: OrgRole | string | null | undefined
  twoFactorEnabled: boolean
  /** Id of the administrator previewing as this account, or null for a normal sign-in. */
  impersonatedBy: string | null | undefined
  /** Active organisation is a free demo workspace. Only consulted for owner/admin candidates. */
  isDemoWorkspace?: boolean
  /** Active organisation is still being set up (onboarding not completed). */
  onboardingInProgress?: boolean
  /** The account has a password credential enrolment can verify against. Defaults to true. */
  hasPasswordCredential?: boolean
  /** twoFactorEnforcementEnabled() for the current environment. */
  enforcementEnabled: boolean
}

export type TwoFactorEnrolmentDecision = {
  required: boolean
  reason:
    | "required"
    | "enforcement-off"
    | "already-enabled"
    | "not-owner-or-admin"
    | "impersonated"
    | "demo-workspace"
    | "onboarding-in-progress"
    | "no-password-credential"
    /** Server resolver only: an exemption lookup failed and the gate failed open. */
    | "lookup-failed"
}

export function decideTwoFactorEnrolment(facts: TwoFactorEnrolmentFacts): TwoFactorEnrolmentDecision {
  if (!facts.enforcementEnabled) return { required: false, reason: "enforcement-off" }
  if (facts.twoFactorEnabled) return { required: false, reason: "already-enabled" }
  if (facts.orgRole !== "owner" && facts.orgRole !== "admin") return { required: false, reason: "not-owner-or-admin" }
  if (facts.impersonatedBy) return { required: false, reason: "impersonated" }
  if (facts.isDemoWorkspace) return { required: false, reason: "demo-workspace" }
  if (facts.onboardingInProgress) return { required: false, reason: "onboarding-in-progress" }
  if (facts.hasPasswordCredential === false) return { required: false, reason: "no-password-credential" }
  return { required: true, reason: "required" }
}

/**
 * Dashboard paths a gated owner/admin may still open. Everything else under /dashboard
 * redirects to the enrolment page. Sign-out and the Better Auth endpoints (/api/auth/*,
 * including the two-factor enrolment calls themselves) are outside the dashboard layout
 * and are never gated.
 *  - the enrolment page itself (otherwise the redirect would loop);
 *  - onboarding, so a new owner can finish setting up (the resolver also exempts them);
 *  - invitation acceptance, so an invited user can join before being gated as an admin of
 *    the organisation they just joined.
 */
const EXEMPT_PREFIXES = [TWO_FACTOR_ENROLMENT_PATH, "/dashboard/onboarding", "/dashboard/invitations/accept"] as const

export function isTwoFactorExemptPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false
  // Vercel/Next may present RSC forms of a page path ("/dashboard/account/security.rsc",
  // "/dashboard/account/security.segments/_tree.segment.rsc"); normalise to the page path.
  const path =
    pathname
      .replace(/\.segments\/.*$/, "")
      .replace(/\.rsc$/, "")
      .replace(/\/+$/, "") || "/"
  return EXEMPT_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix + "/"))
}
