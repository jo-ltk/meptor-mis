/**
 * Razorpay Webhook Processor & State-Transition Matrix
 *
 * Handles:
 * - Durable event persistence with unique (provider, provider_event_id) constraint
 * - Concurrent duplicate delivery protection (ON CONFLICT DO NOTHING)
 * - Retryable failed event processing
 * - Explicit subscription state-transition matrix preventing stale/out-of-order
 *   events from overwriting newer or terminal states (cancelled, expired)
 * - Authoritative provider state reconciliation when a contradictory or
 *   potentially stale transition is detected
 * - Transactional payment-to-invoice mapping with amount/currency validation
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from "drizzle-orm"
import { getDb } from "@/db"

export type SubscriptionStatus =
  | "trialing"
  | "active"
  | "past_due"
  | "suspended"
  | "cancelled"
  | "expired"

/**
 * Terminal subscription states that must NEVER be reactivated or overwritten
 * by delayed/out-of-order webhook events.
 */
export const TERMINAL_SUBSCRIPTION_STATES: ReadonlySet<SubscriptionStatus> = new Set([
  "cancelled",
  "expired",
])

/**
 * Explicit state-transition matrix for webhook-driven subscription updates.
 * Key = current local status, Value = set of target statuses allowed from it.
 */
export const ALLOWED_WEBHOOK_TRANSITIONS: Record<
  SubscriptionStatus,
  ReadonlySet<SubscriptionStatus>
> = {
  trialing: new Set(["trialing", "active", "past_due", "suspended", "cancelled", "expired"]),
  active: new Set(["active", "past_due", "suspended", "cancelled", "expired"]),
  past_due: new Set(["active", "past_due", "suspended", "cancelled", "expired"]),
  suspended: new Set(["active", "past_due", "suspended", "cancelled", "expired"]),
  cancelled: new Set(["cancelled"]), // Terminal: cannot be reactivated
  expired: new Set(["expired"]), // Terminal: cannot be reactivated
}

/**
 * Maps Razorpay subscription status strings to internal SubscriptionStatus.
 */
export function mapRazorpayStatus(razorpayStatus: string): SubscriptionStatus | null {
  switch (razorpayStatus) {
    case "created":
    case "authenticated":
      return "trialing"
    case "active":
      return "active"
    case "pending":
      return "past_due"
    case "halted":
      return "suspended"
    case "cancelled":
      return "cancelled"
    case "completed":
    case "expired":
      return "expired"
    default:
      return null
  }
}

export interface ProviderSubscriptionFetcher {
  fetchSubscription(providerSubscriptionId: string): Promise<{ status: string } | null>
}

export interface WebhookProcessResult {
  status: "processed" | "duplicate" | "ignored_stale"
  eventId: string
  eventType: string
}

/**
 * Evaluates whether a subscription transition from `currentStatus` to `targetStatus`
 * is safe, given optional event/period timestamps and an optional provider fetcher.
 */
export async function resolveSubscriptionTransition(params: {
  currentStatus: SubscriptionStatus
  targetStatus: SubscriptionStatus
  currentPeriodEnd: Date | null
  eventPeriodEnd: Date | null
  providerSubscriptionId: string | null
  providerFetcher?: ProviderSubscriptionFetcher | null
}): Promise<{ allowed: boolean; finalStatus: SubscriptionStatus; reason: string }> {
  const {
    currentStatus,
    targetStatus,
    currentPeriodEnd,
    eventPeriodEnd,
    providerSubscriptionId,
    providerFetcher,
  } = params

  // 1. Terminal states (cancelled, expired) can never be reactivated by delayed events
  if (TERMINAL_SUBSCRIPTION_STATES.has(currentStatus) && targetStatus !== currentStatus) {
    return {
      allowed: false,
      finalStatus: currentStatus,
      reason: `terminal_state_${currentStatus}_blocks_${targetStatus}`,
    }
  }

  // 2. Check explicit transition matrix
  const allowedTargets = ALLOWED_WEBHOOK_TRANSITIONS[currentStatus]
  if (!allowedTargets || !allowedTargets.has(targetStatus)) {
    return {
      allowed: false,
      finalStatus: currentStatus,
      reason: `disallowed_transition_${currentStatus}_to_${targetStatus}`,
    }
  }

  // 3. Detect potentially stale/out-of-order events:
  //    a) Event period end is strictly older than our current period end
  if (
    currentPeriodEnd &&
    eventPeriodEnd &&
    eventPeriodEnd.getTime() < currentPeriodEnd.getTime()
  ) {
    return {
      allowed: false,
      finalStatus: currentStatus,
      reason: "stale_event_period_older_than_current",
    }
  }

  //    b) Potentially contradictory downgrade (e.g. active -> past_due/suspended):
  //       Query authoritative provider state when available.
  const isDowngrade =
    currentStatus === "active" && (targetStatus === "past_due" || targetStatus === "suspended")

  if (isDowngrade && providerSubscriptionId && providerFetcher) {
    try {
      const authoritative = await providerFetcher.fetchSubscription(providerSubscriptionId)
      if (authoritative) {
        const mapped = mapRazorpayStatus(authoritative.status)
        if (mapped && mapped !== targetStatus) {
          // Provider says subscription is actually in a different state (e.g. still active)
          if (mapped === currentStatus) {
            return {
              allowed: false,
              finalStatus: currentStatus,
              reason: `provider_authoritative_state_is_${mapped}`,
            }
          }
          // Provider has an even newer terminal or valid state
          if (allowedTargets.has(mapped)) {
            return {
              allowed: true,
              finalStatus: mapped,
              reason: `reconciled_with_provider_${mapped}`,
            }
          }
        }
      }
    } catch {
      // Provider state cannot be retrieved Ã¢â‚¬â€ fall back to safe local policy:
      // Do not silently downgrade an active subscription if we cannot verify
      // unless it's a direct halt/cancel, or allow only if not contradictory.
      // For active -> past_due when provider is unreachable, we still allow
      // only if eventPeriodEnd >= currentPeriodEnd (checked above).
    }
  }

  return {
    allowed: true,
    finalStatus: targetStatus,
    reason: "allowed_by_matrix",
  }
}

/**
 * Persists and processes a Razorpay webhook event idempotently.
 * - Uses DB-atomic claim (SECURITY DEFINER function) for concurrent duplicate deliveries.
 * - Allows retrying events that previously failed.
 * - Updates status to 'processed' on success or 'failed' on error.
 *
 * IMPORTANT: call with a dedicated webhook DB connection (meptor_webhook). Signature verification
 * must happen in the route before calling this function.
 */
export async function processRazorpayWebhookEvent(params: {
  db: ReturnType<typeof getDb>
  eventId: string
  payload: any
  providerFetcher?: ProviderSubscriptionFetcher | null
}): Promise<WebhookProcessResult> {
  const { db, eventId, payload, providerFetcher } = params
  const eventType: string = payload.event ?? "unknown"

  const claimRows = (await run(db, sql`select id, claim from public.app_webhook_claim_event('razorpay', ${eventId}, ${eventType}, ${JSON.stringify(payload)}::jsonb)`)) as unknown as Array<{ id: string; claim: string }>
  const claim = claimRows[0]
  if (!claim || !claim.id || claim.claim === "duplicate") {
    return { status: "duplicate", eventId, eventType }
  }
  const webhookRecordId = claim.id as string

  try {
    await dispatchRazorpayEvent(db, payload, providerFetcher)

    await run(db, sql`select public.app_webhook_mark_event(${webhookRecordId}::uuid, 'processed', null)`)
    return { status: "processed", eventId, eventType }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await run(db, sql`select public.app_webhook_mark_event(${webhookRecordId}::uuid, 'failed', ${message})`)
    throw error
  }
}

async function dispatchRazorpayEvent(
  db: ReturnType<typeof getDb>,
  payload: any,
  providerFetcher?: ProviderSubscriptionFetcher | null
) {
  const eventType = payload.event
  const payloadEntity = payload.payload ?? {}

  switch (eventType) {
    case "subscription.created":
    case "subscription.authenticated":
      // P9.3: authentication is NOT activation. Authenticated/created -> trialing; only subscription.activated -> active.
      await handleSubscriptionStateChange(
        db,
        payloadEntity.subscription?.entity ?? payloadEntity.subscription,
        "trialing",
        eventType,
        providerFetcher
      )
      break

    case "subscription.activated":
      await handleSubscriptionStateChange(
        db,
        payloadEntity.subscription?.entity ?? payloadEntity.subscription,
        "active",
        "subscription.activated",
        providerFetcher
      )
      break

    case "subscription.charged":
      await handleSubscriptionCharged(
        db,
        payloadEntity.subscription?.entity ?? payloadEntity.subscription,
        payloadEntity.payment?.entity ?? payloadEntity.payment
      )
      break

    case "subscription.pending":
      await handleSubscriptionStateChange(
        db,
        payloadEntity.subscription?.entity ?? payloadEntity.subscription,
        "past_due",
        "subscription.pending",
        providerFetcher
      )
      break

    case "subscription.halted":
      await handleSubscriptionStateChange(
        db,
        payloadEntity.subscription?.entity ?? payloadEntity.subscription,
        "suspended",
        "subscription.halted",
        providerFetcher
      )
      break

    case "subscription.cancelled":
      await handleSubscriptionStateChange(
        db,
        payloadEntity.subscription?.entity ?? payloadEntity.subscription,
        "cancelled",
        "subscription.cancelled",
        providerFetcher
      )
      break

    case "subscription.completed":
      await handleSubscriptionStateChange(
        db,
        payloadEntity.subscription?.entity ?? payloadEntity.subscription,
        "expired",
        "subscription.completed",
        providerFetcher
      )
      break

    case "payment.captured":
      await handlePaymentCaptured(db, payloadEntity.payment?.entity ?? payloadEntity.payment)
      break

    case "payment.failed":
      await handlePaymentFailed(db, payloadEntity.payment?.entity ?? payloadEntity.payment)
      break

    default:
      // Unhandled event types are safely acknowledged
      break
  }
}

async function run(db: ReturnType<typeof getDb>, query: any) {
  try {
    return await db.execute(query)
  } catch (e: any) {
    const cause = e?.cause
    if (cause && typeof cause.message === "string") throw cause
    throw e
  }
}

type ResolvedSub = {
  id: string
  organisation_id: string
  status: SubscriptionStatus
  provider_subscription_id: string
  current_period_start: Date | null
  current_period_end: Date | null
}

async function resolveSubscription(db: ReturnType<typeof getDb>, providerSubscriptionId: string): Promise<ResolvedSub | null> {
  const rows = (await run(db, sql`select id, organisation_id, status, provider_subscription_id, current_period_start, current_period_end from public.app_webhook_resolve_subscription(${providerSubscriptionId})`)) as unknown as ResolvedSub[]
  return rows[0] ?? null
}

async function handleSubscriptionStateChange(
  db: ReturnType<typeof getDb>,
  subscription: any,
  targetStatus: SubscriptionStatus,
  eventType: string,
  providerFetcher?: ProviderSubscriptionFetcher | null
) {
  if (!subscription?.id) return

  const internalSub = await resolveSubscription(db, String(subscription.id))
  if (!internalSub) return

  const eventPeriodStart = subscription.current_start
    ? new Date(subscription.current_start * 1000)
    : subscription.start_at
      ? new Date(subscription.start_at * 1000)
      : null
  const eventPeriodEnd = subscription.current_end
    ? new Date(subscription.current_end * 1000)
    : null

  const decision = await resolveSubscriptionTransition({
    currentStatus: internalSub.status as SubscriptionStatus,
    targetStatus,
    currentPeriodEnd: internalSub.current_period_end ?? null,
    eventPeriodEnd,
    providerSubscriptionId: internalSub.provider_subscription_id,
    providerFetcher,
  })

  if (!decision.allowed) {
    await run(db, sql`select public.app_webhook_record_billing_event(${eventType + ".ignored"}, 'subscription', ${internalSub.id}::text, ${internalSub.id}::uuid, ${internalSub.provider_subscription_id}, ${JSON.stringify({
      razorpaySubscriptionId: subscription.id,
      currentStatus: internalSub.status,
      targetStatus,
      reason: decision.reason,
    })}::jsonb)`)
    return
  }

  const cancelledAt = decision.finalStatus === "cancelled" ? new Date() : null

  await run(db, sql`select public.app_webhook_apply_subscription_state(${internalSub.provider_subscription_id}, ${decision.finalStatus}, ${eventType}, ${eventPeriodStart}, ${eventPeriodEnd}, ${JSON.stringify({
    razorpaySubscriptionId: subscription.id,
    fromStatus: internalSub.status,
    toStatus: decision.finalStatus,
    reason: decision.reason,
  })}::jsonb, ${cancelledAt})`)
}

async function handleSubscriptionCharged(
  db: ReturnType<typeof getDb>,
  subscription: any,
  payment: any
) {
  if (!subscription?.id || !payment) return
  const providerSubscriptionId = String(subscription.id)

  const periodStart = subscription.current_start
    ? new Date(subscription.current_start * 1000)
    : new Date()
  const periodEnd = subscription.current_end
    ? new Date(subscription.current_end * 1000)
    : new Date()

  const amountMinor = Number(payment.amount ?? 0)
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new Error(`Invalid payment amount: ${payment.amount}`)
  }

  await run(db, sql`select public.app_webhook_apply_subscription_charged(${providerSubscriptionId}, ${payment.invoice_id ?? null}, ${amountMinor}, ${payment.currency || "INR"}, ${periodStart}, ${periodEnd}, ${JSON.stringify({
    razorpaySubscriptionId: subscription.id,
  })}::jsonb)`)
}

export async function handlePaymentCaptured(db: ReturnType<typeof getDb>, payment: any) {
  if (!payment?.id) return

  const providerSubscriptionId = payment.subscription_id || payment.notes?.subscription_id
  if (!providerSubscriptionId) {
    return
  }

  const amountMinor = Number(payment.amount)
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new Error(`Invalid captured payment amount: ${payment.amount}`)
  }

  const currency = typeof payment.currency === "string" ? payment.currency.toUpperCase() : ""
  if (!currency || currency.length !== 3) {
    throw new Error(`Invalid captured payment currency: ${payment.currency}`)
  }

  const providerInvoiceId = payment.invoice_id || payment.notes?.invoice_id || null

  await run(db, sql`select public.app_webhook_apply_payment_captured(${String(providerSubscriptionId)}, ${String(payment.id)}, ${providerInvoiceId}, ${amountMinor}, ${currency}, ${JSON.stringify({
    razorpayPaymentId: payment.id,
    razorpaySubscriptionId: providerSubscriptionId,
    providerInvoiceId,
    amountMinor,
    currency,
  })}::jsonb)`)
}

export async function handlePaymentFailed(db: ReturnType<typeof getDb>, payment: any) {
  if (!payment?.id) return

  const providerSubscriptionId = payment.subscription_id || payment.notes?.subscription_id
  if (!providerSubscriptionId) return

  const amountMinor = Number(payment.amount ?? 0)
  const currency = typeof payment.currency === "string" ? payment.currency.toUpperCase() : "INR"
  const providerInvoiceId = payment.invoice_id || payment.notes?.invoice_id || null

  await run(db, sql`select public.app_webhook_apply_payment_failed(${String(providerSubscriptionId)}, ${String(payment.id)}, ${providerInvoiceId}, ${amountMinor}, ${currency}, ${payment.error_description || payment.error_code || "Payment failed"}, ${JSON.stringify({
    razorpayPaymentId: payment.id,
    razorpaySubscriptionId: providerSubscriptionId,
    providerInvoiceId,
    amountMinor,
    currency,
    reason: payment.error_description || payment.error_code || "Payment failed",
  })}::jsonb)`)
}

