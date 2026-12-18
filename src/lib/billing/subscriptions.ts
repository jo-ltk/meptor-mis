/**
 * Subscription lifecycle management service.
 *
 * Handles organisation subscriptions, trials, renewals, cancellations, and state transitions.
 */
import "server-only"
import { eq, and } from "drizzle-orm"
import { getDb } from "@/db"
import { organisationSubscriptions, billingCustomers, billingEvents, organisationEntitlements } from "@/db/schema"
import { getCurrentUser } from "@/lib/session"
import { resolveActiveOrganisation, withOrganisationContext } from "@/lib/organisation-context"
import { getPaymentProviderAdapter, type SubscriptionStatus } from "./provider"
import { getPlanByCode, type PlanFeatures } from "./plans"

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

export interface CreateSubscriptionInput {
  organisationId: string
  planCode: string
  trialDays?: number
}

export interface SubscriptionOutput {
  id: string
  organisationId: string
  planId: string
  status: SubscriptionStatus
  providerSubscriptionId: string | null
  trialEndsAt: Date | null
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
  cancelledAt: Date | null
  expiresAt: Date | null
  gracePeriodEndsAt: Date | null
  features: PlanFeatures
  createdAt: Date
  updatedAt: Date
}

/**
 * Get the current active subscription for an organisation.
 */
export async function getActiveSubscription(organisationId: string): Promise<SubscriptionOutput | null> {
  const row = await getDb()
    .select()
    .from(organisationSubscriptions)
    .where(and(eq(organisationSubscriptions.organisationId, organisationId), eq(organisationSubscriptions.status, "active")))
    .limit(1)

  if (!row[0]) return null
  return parseSubscriptionRow(row[0])
}

/**
 * Create a new subscription for an organisation.
 *
 * Flow:
 * 1. Validate plan exists
 * 2. Create billing customer in payment provider
 * 3. Create subscription in payment provider
 * 4. Record subscription in database
 * 5. Derive and store entitlements
 * 6. Audit log
 */
export async function createSubscription(input: CreateSubscriptionInput): Promise<SubscriptionOutput> {
  const user = await getCurrentUser()
  const orgId = input.organisationId || (await getCurrentOrgId())

  if (!orgId) {
    throw new Error("Organisation ID is required")
  }
  if (!user) {
    throw new Error("Authentication required")
  }

  // Validate plan (subscription_plans is platform-global, not tenant RLS-protected)
  const plan = await getPlanByCode(input.planCode)
  if (!plan) {
    throw new Error("Plan not found")
  }

  const adapter = await getPaymentProviderAdapter()

  // Create or get billing customer inside the verified tenant context.
  const customer = await withOrganisationContext(user.id, orgId, () => getOrCreateBillingCustomer(orgId, user.email))

  // Create subscription in the payment provider OUTSIDE the database transaction (no locks/network in a tx).
  const providerSubscription = await adapter.createSubscription({
    customerId: customer.providerCustomerId,
    planId: plan.id,
    trialDays: input.trialDays || plan.trialDays || undefined,
    metadata: { organisationId: orgId },
  })

  // Record subscription, entitlements and the audit event atomically inside the verified context.
  const created = await withOrganisationContext(user.id, orgId, async () => {
    const [row] = await getDb()
      .insert(organisationSubscriptions)
      .values({
        organisationId: orgId,
        planId: plan.id,
        status: providerSubscription.status,
        providerSubscriptionId: providerSubscription.providerSubscriptionId,
        trialEndsAt: providerSubscription.trialEnd,
        currentPeriodStart: providerSubscription.currentPeriodStart,
        currentPeriodEnd: providerSubscription.currentPeriodEnd,
        featuresJson: JSON.stringify(plan.features),
      })
      .returning()

    if (!row) throw new Error("Subscription insert returned no row.")
    await updateEntitlements(orgId, row.id, plan.features)

    await getDb()
      .insert(billingEvents)
      .values({
        organisationId: orgId,
        eventType: "subscription_created",
        entityId: row.id,
        entityType: "subscription",
        detailsJson: JSON.stringify({ planCode: input.planCode, trialDays: input.trialDays }),
        userId: user.id,
      })
    return row
  })

  return parseSubscriptionRow(created)
}

/**
 * Cancel an organisation's subscription.
 *
 * Supports:
 * - Immediate cancellation
 * - Cancel at period end (grace period)
 */
export async function cancelSubscription(organisationId: string, cancelAtPeriodEnd: boolean = true): Promise<void> {
  const user = await getCurrentUser()
  const orgId = organisationId || (await getCurrentOrgId())

  if (!orgId) {
    throw new Error("Organisation ID is required")
  }
  if (!user) {
    throw new Error("Authentication required")
  }

  const subscription = await withOrganisationContext(user.id, orgId, () => getActiveSubscription(orgId))
  if (!subscription) {
    throw new Error("No active subscription found")
  }

  const adapter = await getPaymentProviderAdapter()

  // Call the provider outside the database transaction.
  if (subscription.providerSubscriptionId) {
    await adapter.cancelSubscription({
      providerSubscriptionId: subscription.providerSubscriptionId,
      cancelAtPeriodEnd,
    })
  }

  await withOrganisationContext(user.id, orgId, async () => {
    if (cancelAtPeriodEnd) {
      await getDb()
        .update(organisationSubscriptions)
        .set({
          cancelledAt: new Date(),
          gracePeriodEndsAt: subscription.currentPeriodEnd,
          updatedAt: new Date(),
        })
        .where(eq(organisationSubscriptions.id, subscription.id))
    } else {
      await getDb()
        .update(organisationSubscriptions)
        .set({
          status: "cancelled",
          cancelledAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(organisationSubscriptions.id, subscription.id))
    }

    await getDb()
      .insert(billingEvents)
      .values({
        organisationId: orgId,
        eventType: "subscription_cancelled",
        entityId: subscription.id,
        entityType: "subscription",
        detailsJson: JSON.stringify({ cancelAtPeriodEnd }),
        userId: user.id,
      })
  })
}

/**
 * Get or create a billing customer for an organisation.
 */
async function getOrCreateBillingCustomer(organisationId: string, email: string | null | undefined) {
  const adapter = await getPaymentProviderAdapter()

  // Check if customer already exists
  const existing = await getDb()
    .select()
    .from(billingCustomers)
    .where(and(eq(billingCustomers.organisationId, organisationId), eq(billingCustomers.provider, adapter.provider)))
    .limit(1)

  if (existing[0]) {
    return existing[0]
  }

  // Create new customer (simplified - in production, this would call the provider API)
  const providerCustomerId = `cust_${organisationId}`

  const [created] = await getDb()
    .insert(billingCustomers)
    .values({
      organisationId,
      providerCustomerId,
      provider: adapter.provider,
      email: email || undefined,
    })
    .returning()

  if (!created) throw new Error("Billing customer insert returned no row.")
  return created
}

/**
 * Update entitlements for an organisation based on subscription.
 */
async function updateEntitlements(organisationId: string, subscriptionId: string, features: PlanFeatures) {
  // Delete existing entitlements
  await getDb().delete(organisationEntitlements).where(eq(organisationEntitlements.organisationId, organisationId))

  // Insert new entitlements
  const entitlements = Object.entries(features).map(([feature, value]) => ({
    organisationId,
    feature,
    limitValue: typeof value === "number" ? value : null,
    enabled: typeof value === "boolean" ? value : true,
    subscriptionId,
  }))

  if (entitlements.length > 0) {
    await getDb().insert(organisationEntitlements).values(entitlements)
  }
}

/**
 * Parse a subscription row from the database.
 */
function parseSubscriptionRow(row: typeof organisationSubscriptions.$inferSelect): SubscriptionOutput {
  let features: PlanFeatures = {}
  try {
    features = JSON.parse(row.featuresJson) as PlanFeatures
  } catch {
    // If parsing fails, use empty features
  }

  return {
    id: row.id,
    organisationId: row.organisationId,
    planId: row.planId,
    status: row.status as SubscriptionStatus,
    providerSubscriptionId: row.providerSubscriptionId,
    trialEndsAt: row.trialEndsAt,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelledAt: row.cancelledAt,
    expiresAt: row.expiresAt,
    gracePeriodEndsAt: row.gracePeriodEndsAt,
    features,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
