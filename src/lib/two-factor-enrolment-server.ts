/**
 * Server-side facts for the forced owner/admin two-step verification enrolment decision
 * (the pure rules are in src/lib/two-factor-enrolment.ts).
 *
 * The extra lookups (demo licence, onboarding state, password credential) run ONLY for a
 * user who is otherwise a candidate (owner/admin of the active organisation, no two-step
 * verification, enforcement on), so normal staff requests pay nothing. If a lookup fails,
 * the gate fails OPEN: a transient error must never lock an administrator out of the
 * dashboard with no way through. The decision is memoised per request like the licence
 * lookup (React cache), so the layout, page guard and action guard share one answer.
 */
import "server-only"
import { cache } from "react"
import { and, eq, isNotNull } from "drizzle-orm"
import { getAuthDb } from "@/db"
import { account } from "@/db/schema"
import { withUserContext } from "@/db/rls"
import { isDemoLicence } from "@/lib/demo/model"
import { readLicence } from "@/lib/licence/service"
import { onboardingStateFor } from "@/lib/onboarding/access"
import { decideTwoFactorEnrolment, twoFactorEnforcementEnabled, type TwoFactorEnrolmentDecision } from "@/lib/two-factor-enrolment"

export type TwoFactorCandidate = {
  id: string
  orgRole?: string | null
  activeOrganisationId?: string | null
  twoFactorEnabled: boolean
  impersonatedBy: string | null
}

/** True when the account can prove its current password to Better Auth's enrolment endpoint. */
export async function hasPasswordCredential(userId: string): Promise<boolean> {
  const [row] = await getAuthDb()
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential"), isNotNull(account.password)))
    .limit(1)
  return !!row
}

const lookup = cache(
  async (
    userId: string,
    orgRole: string,
    organisationId: string,
    twoFactorEnabled: boolean,
    impersonatedBy: string,
  ): Promise<TwoFactorEnrolmentDecision> => {
    const base = {
      orgRole: orgRole || null,
      twoFactorEnabled,
      impersonatedBy: impersonatedBy || null,
      enforcementEnabled: twoFactorEnforcementEnabled(),
    }
    // Cheap facts first: non-candidates never touch the database.
    const preliminary = decideTwoFactorEnrolment(base)
    if (!preliminary.required || !organisationId) return preliminary
    try {
      // Sequential, not parallel: the licence and onboarding reads share the request's
      // verified transaction when one is already open (server actions), and this path is
      // only taken by an unenrolled owner/admin.
      const licence = await withUserContext(userId, organisationId, (tx) => readLicence(tx, organisationId))
      const onboarding = await onboardingStateFor({ id: userId, activeOrganisationId: organisationId })
      const password = await hasPasswordCredential(userId)
      return decideTwoFactorEnrolment({
        ...base,
        isDemoWorkspace: !!licence && isDemoLicence(licence),
        onboardingInProgress: onboarding.status === "in_progress",
        hasPasswordCredential: password,
      })
    } catch (e) {
      // Fail open (see header): log the error name only, never row data or parameters.
      console.error("[two-factor-enrolment] exemption lookup failed; allowing access", e instanceof Error ? e.name : "UnknownError")
      return { required: false, reason: "lookup-failed" }
    }
  },
)

/**
 * Whether this user must enrol in two-step verification before using the dashboard.
 * `orgRole` overrides the role carried on the session user when the caller has just
 * resolved the membership itself (organisation-permissions.ts).
 */
export function twoFactorEnrolmentFor(user: TwoFactorCandidate, orgRole?: string | null): Promise<TwoFactorEnrolmentDecision> {
  return lookup(user.id, orgRole ?? user.orgRole ?? "", user.activeOrganisationId ?? "", user.twoFactorEnabled, user.impersonatedBy ?? "")
}

export async function twoFactorEnrolmentRequired(user: TwoFactorCandidate, orgRole?: string | null): Promise<boolean> {
  return (await twoFactorEnrolmentFor(user, orgRole)).required
}
