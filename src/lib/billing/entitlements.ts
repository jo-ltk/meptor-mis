/**
 * Subscription entitlement service.
 *
 * Provides server-side checks for feature access and usage limits.
 * All feature access must be validated here - never rely solely on frontend checks.
 */
import "server-only"
import { eq, and, desc } from "drizzle-orm"
import { getDb } from "@/db"
import { organisationEntitlements, organisations, organisationSubscriptions } from "@/db/schema"
import { getCurrentUser } from "@/lib/session"
import { resolveActiveOrganisation } from "@/lib/organisation-context"

/**
 * Get the current organisation ID from the user's session.
 * Returns null if no active organisation is set.
 */
async function getCurrentOrgId(): Promise<string | null> {
  const user = await getCurrentUser()
  if (!user) return null

  const membership = await resolveActiveOrganisation(user.id, user.activeOrganisationId)
  return membership?.organisationId || null
}

export interface Entitlement {
  feature: string
  enabled: boolean
  limitValue: number | null
}

export interface OrganisationEntitlements {
  maxUsers?: number
  maxCandidates?: number
  maxActiveJobs?: number
  maxStorageGb?: number
  aiEnabled?: boolean
  reportExportEnabled?: boolean
  integrationsEnabled?: boolean
  [key: string]: boolean | number | undefined
}

/**
 * Get all entitlements for the current organisation.
 */
export async function getOrganisationEntitlements(organisationId?: string): Promise<OrganisationEntitlements> {
  const orgId = organisationId || (await getCurrentOrgId())

  if (!orgId) {
    // Default free tier entitlements for unauthenticated users
    return {
      maxUsers: 1,
      maxCandidates: 10,
      maxActiveJobs: 5,
      maxStorageGb: 1,
      aiEnabled: false,
      reportExportEnabled: true,
      integrationsEnabled: false,
    }
  }

  const rows = await getDb()
    .select()
    .from(organisationEntitlements)
    .where(eq(organisationEntitlements.organisationId, orgId))

  const entitlements: OrganisationEntitlements = {}
  for (const row of rows) {
    if (row.limitValue !== null) {
      entitlements[row.feature] = row.limitValue
    } else {
      entitlements[row.feature] = row.enabled
    }
  }

  // Default values if no entitlements exist (free tier)
  if (Object.keys(entitlements).length === 0) {
    return {
      maxUsers: 1,
      maxCandidates: 10,
      maxActiveJobs: 5,
      maxStorageGb: 1,
      aiEnabled: false,
      reportExportEnabled: true,
      integrationsEnabled: false,
    }
  }

  return entitlements
}

/**
 * Check if a feature is enabled for the current organisation.
 */
export async function isFeatureEnabled(feature: string, organisationId?: string): Promise<boolean> {
  const orgId = organisationId || (await getCurrentOrgId())

  if (!orgId) {
    // Unauthenticated users get minimal access
    return feature === "reportExportEnabled"
  }

  const row = await getDb()
    .select()
    .from(organisationEntitlements)
    .where(and(eq(organisationEntitlements.organisationId, orgId), eq(organisationEntitlements.feature, feature)))
    .limit(1)

  if (!row[0]) {
    // Feature not found - default to disabled for paid features
    return feature === "reportExportEnabled"
  }

  return row[0].enabled
}

/**
 * Check if a usage limit is within bounds.
 * Throws if the limit is exceeded.
 */
export async function checkUsageLimit(
  feature: string,
  currentUsage: number,
  organisationId?: string
): Promise<void> {
  const orgId = organisationId || (await getCurrentOrgId())

  if (!orgId) {
    // Unauthenticated users have minimal limits
    const freeLimits: Record<string, number> = {
      maxUsers: 1,
      maxCandidates: 10,
      maxActiveJobs: 5,
    }
    const limit = freeLimits[feature]
    if (limit !== undefined && currentUsage >= limit) {
      throw new Error(`Free tier limit exceeded for ${feature}. Please upgrade to continue.`)
    }
    return
  }

  const row = await getDb()
    .select()
    .from(organisationEntitlements)
    .where(and(eq(organisationEntitlements.organisationId, orgId), eq(organisationEntitlements.feature, feature)))
    .limit(1)

  if (!row[0] || row[0].limitValue === null) {
    // No limit defined
    return
  }

  if (currentUsage >= row[0].limitValue) {
    throw new Error(
      `Usage limit exceeded for ${feature} (${currentUsage}/${row[0].limitValue}). Please upgrade your plan.`
    )
  }
}

/**
 * Check if the organisation's subscription is active and not past due.
 *
 * Returns false if:
 * - No subscription exists
 * - Subscription is cancelled, expired, or suspended
 * - Subscription is past due and grace period has ended
 */
export async function isSubscriptionActive(organisationId?: string): Promise<boolean> {
  const orgId = organisationId || (await getCurrentOrgId())

  if (!orgId) {
    return false
  }

  const subscription = await getDb()
    .select()
    .from(organisationSubscriptions)
    .where(and(eq(organisationSubscriptions.organisationId, orgId), eq(organisationSubscriptions.status, "active")))
    .limit(1)

  if (!subscription[0]) {
    return false
  }

  // Check if past grace period
  if (subscription[0].gracePeriodEndsAt && new Date() > subscription[0].gracePeriodEndsAt) {
    return false
  }

  // Check if expired
  if (subscription[0].expiresAt && new Date() > subscription[0].expiresAt) {
    return false
  }

  return true
}

/**
 * Require an active subscription.
 * Throws if the subscription is not active.
 */
export async function requireActiveSubscription(organisationId?: string): Promise<void> {
  const orgId = organisationId || (await getCurrentOrgId()) || undefined
  if (!(await isSubscriptionActive(orgId))) {
    throw new Error("An active subscription is required to access this feature.")
  }
}

/**
 * Get subscription status for display.
 */
export async function getSubscriptionStatus(organisationId?: string): Promise<{
  hasSubscription: boolean
  status: string | null
  trialEndsAt: Date | null
  currentPeriodEnd: Date | null
}> {
  const orgId = organisationId || (await getCurrentOrgId())

  if (!orgId) {
    return {
      hasSubscription: false,
      status: null,
      trialEndsAt: null,
      currentPeriodEnd: null,
    }
  }

  const subscription = await getDb()
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.organisationId, orgId))
    .orderBy(desc(organisationSubscriptions.createdAt))
    .limit(1)

  if (!subscription[0]) {
    return {
      hasSubscription: false,
      status: null,
      trialEndsAt: null,
      currentPeriodEnd: null,
    }
  }

  return {
    hasSubscription: true,
    status: subscription[0].status,
    trialEndsAt: subscription[0].trialEndsAt,
    currentPeriodEnd: subscription[0].currentPeriodEnd,
  }
}
