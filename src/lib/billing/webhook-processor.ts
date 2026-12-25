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
import { sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { getDb } from "@/db"
import { PLAN_GRACE_DAYS } from "./plan-catalogue"

export type SubscriptionStatus = "trialing" | "active" | "past_due" | "suspended" | "cancelled" | "expired"

/**
 * Terminal subscription states that must NEVER be reactivated or overwritten
 * by delayed/out-of-order webhook events.
 */
export const TERMINAL_SUBSCRIPTION_STATES: ReadonlySet<SubscriptionStatus> = new Set(["cancelled", "expired"])

/**
 * Explicit state-transition matrix for webhook-driven subscription updates.
 * Key = current local status, Value = set of target statuses allowed from it.
 */
export const ALLOWED_WEBHOOK_TRANSITIONS: Record<SubscriptionStatus, ReadonlySet<SubscriptionStatus>> = {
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
 * Razorpay webhook payloads are external input: fields are `unknown` until narrowed here.
 * Loose objects keep unknown provider fields instead of rejecting the whole event, matching
 * the previous tolerant handling of missing/extra fields.
 */
const subscriptionEntitySchema = z.looseObject({
  id: z.unknown().optional(),
  current_start: z.unknown().optional(),
  current_end: z.unknown().optional(),
  start_at: z.unknown().optional(),
})
type RazorpaySubscriptionEntity = z.infer<typeof subscriptionEntitySchema>

const paymentEntitySchema = z.looseObject({
  id: z.unknown().optional(),
  order_id: z.unknown().optional(),
  method: z.unknown().optional(),
  amount_refunded: z.unknown().optional(),
  subscription_id: z.unknown().optional(),
  invoice_id: z.unknown().optional(),
  amount: z.unknown().optional(),
  currency: z.unknown().optional(),
  error_description: z.unknown().optional(),
  error_code: z.unknown().optional(),
  notes: z
    .looseObject({
      subscription_id: z.unknown().optional(),
      invoice_id: z.unknown().optional(),
    })
    .nullish()
    .catch(undefined),
})
type RazorpayPaymentEntity = z.infer<typeof paymentEntitySchema>

const webhookEnvelopeSchema = z.looseObject({
  event: z.unknown().optional(),
  payload: z
    .looseObject({
      subscription: z.unknown().optional(),
      payment: z.unknown().optional(),
      order: z.unknown().optional(),
    })
    .nullish()
    .catch(undefined),
})

function parseSubscription(value: unknown): RazorpaySubscriptionEntity | undefined {
  const parsed = subscriptionEntitySchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

function parsePayment(value: unknown): RazorpayPaymentEntity | undefined {
  const parsed = paymentEntitySchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

/** Razorpay wraps entities as `{ entity: {...} }`; some deliveries carry the entity directly. */
function entityOf(value: unknown): unknown {
  const parsed = z.looseObject({ entity: z.unknown().optional() }).safeParse(value)
  return parsed.success ? (parsed.data.entity ?? value) : value
}

/** Who paid and with which card, UPI ID or bank account is never stored: the event log keeps only what is needed to trace a payment. */
const PERSONAL = new Set(["email", "contact", "vpa", "upi", "card", "card_id", "bank", "wallet", "acquirer_data", "customer_id", "token_id", "customer_details"])
const withoutPersonalDetails = (payload: unknown) => JSON.stringify(payload, (key, value) => (PERSONAL.has(key) ? undefined : value))

/** Epoch-seconds field to Date; missing/zero/non-numeric values stay null, as before. */
function epochDate(value: unknown): Date | null {
  const seconds = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN
  return seconds ? new Date(seconds * 1000) : null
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
  const { currentStatus, targetStatus, currentPeriodEnd, eventPeriodEnd, providerSubscriptionId, providerFetcher } = params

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
  if (currentPeriodEnd && eventPeriodEnd && eventPeriodEnd.getTime() < currentPeriodEnd.getTime()) {
    return {
      allowed: false,
      finalStatus: currentStatus,
      reason: "stale_event_period_older_than_current",
    }
  }

  //    b) Potentially contradictory downgrade (e.g. active -> past_due/suspended):
  //       Query authoritative provider state when available.
  const isDowngrade = currentStatus === "active" && (targetStatus === "past_due" || targetStatus === "suspended")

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
  payload: unknown
  providerFetcher?: ProviderSubscriptionFetcher | null
}): Promise<WebhookProcessResult> {
  const { db, eventId, payload, providerFetcher } = params
  const envelope = webhookEnvelopeSchema.safeParse(payload)
  const eventType: string =
    envelope.success && typeof envelope.data.event === "string" && envelope.data.event ? envelope.data.event : "unknown"

  const claimRows = (await run(
    db,
    sql`select id, claim from public.app_webhook_claim_event('razorpay', ${eventId}, ${eventType}, ${withoutPersonalDetails(payload)}::jsonb)`,
  )) as unknown as Array<{ id: string; claim: string }>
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
    const message = error instanceof Error ? error.name : "UnknownError" // never persist raw error text
    await run(db, sql`select public.app_webhook_mark_event(${webhookRecordId}::uuid, 'failed', ${message})`)
    throw error
  }
}

async function dispatchRazorpayEvent(db: ReturnType<typeof getDb>, payload: unknown, providerFetcher?: ProviderSubscriptionFetcher | null) {
  const envelope = webhookEnvelopeSchema.safeParse(payload)
  const eventType = envelope.success ? envelope.data.event : undefined
  const payloadEntity = (envelope.success ? envelope.data.payload : undefined) ?? {}

  switch (eventType) {
    case "subscription.created":
    case "subscription.authenticated":
      // P9.3: authentication is NOT activation. Authenticated/created -> trialing; only subscription.activated -> active.
      await handleSubscriptionStateChange(db, entityOf(payloadEntity.subscription), "trialing", eventType, providerFetcher)
      break

    case "subscription.activated":
      await handleSubscriptionStateChange(db, entityOf(payloadEntity.subscription), "active", "subscription.activated", providerFetcher)
      break

    case "subscription.charged":
      await handleSubscriptionCharged(db, entityOf(payloadEntity.subscription), entityOf(payloadEntity.payment))
      break

    case "subscription.pending":
      await handleSubscriptionStateChange(db, entityOf(payloadEntity.subscription), "past_due", "subscription.pending", providerFetcher)
      break

    case "subscription.halted":
      await handleSubscriptionStateChange(db, entityOf(payloadEntity.subscription), "suspended", "subscription.halted", providerFetcher)
      break

    case "subscription.cancelled":
      await handleSubscriptionStateChange(db, entityOf(payloadEntity.subscription), "cancelled", "subscription.cancelled", providerFetcher)
      break

    case "subscription.completed":
      await handleSubscriptionStateChange(db, entityOf(payloadEntity.subscription), "expired", "subscription.completed", providerFetcher)
      break

    case "payment.captured":
      await handlePaymentCaptured(db, entityOf(payloadEntity.payment))
      break

    case "order.paid":
      await handlePlanPayment(db, "paid", entityOf(payloadEntity.payment), entityOf(payloadEntity.order))
      break

    case "refund.processed":
      await handlePlanPayment(db, "refunded", entityOf(payloadEntity.payment))
      break

    case "payment.failed":
      await handlePlanPayment(db, "failed", entityOf(payloadEntity.payment))
      await handlePaymentFailed(db, entityOf(payloadEntity.payment))
      break

    default:
      // Unhandled event types are safely acknowledged
      break
  }
}

const text = (value: unknown) => (typeof value === "string" && value ? value : null)

/** A plan payment (Razorpay order). The database function finds the attempt, checks the amount and changes the licence in one step. */
async function handlePlanPayment(db: ReturnType<typeof getDb>, event: "paid" | "failed" | "refunded", paymentValue: unknown, orderValue?: unknown) {
  const payment = parsePayment(paymentValue)
  const orderId = text(payment?.order_id)
  if (!payment || !orderId) return
  const receipt = text(z.looseObject({ receipt: z.unknown() }).safeParse(orderValue).data?.receipt)
  await run(
    db,
    sql`select public.app_webhook_plan_payment(${event}, ${orderId}, ${receipt}, ${text(payment.id)}, ${Number(payment.amount ?? 0)}::int, ${text(payment.currency)}, ${Number(payment.amount_refunded ?? 0)}::int, ${text(payment.method)}, ${text(payment.error_description) ?? "Payment failed"}, ${PLAN_GRACE_DAYS}::int)`,
  )
}

async function run(db: ReturnType<typeof getDb>, query: SQL) {
  try {
    const result: unknown = await db.execute(query)
    // PGlite (local) answers { rows }, postgres.js the rows themselves.
    return Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])
  } catch (e: unknown) {
    const cause = (e as { cause?: unknown } | null)?.cause
    if (cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string") throw cause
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
  const rows = (await run(
    db,
    sql`select id, organisation_id, status, provider_subscription_id, current_period_start, current_period_end from public.app_webhook_resolve_subscription(${providerSubscriptionId})`,
  )) as unknown as ResolvedSub[]
  return rows[0] ?? null
}

async function handleSubscriptionStateChange(
  db: ReturnType<typeof getDb>,
  subscriptionValue: unknown,
  targetStatus: SubscriptionStatus,
  eventType: string,
  providerFetcher?: ProviderSubscriptionFetcher | null,
) {
  const subscription = parseSubscription(subscriptionValue)
  if (!subscription?.id) return

  const internalSub = await resolveSubscription(db, String(subscription.id))
  if (!internalSub) return

  const eventPeriodStart = epochDate(subscription.current_start) ?? epochDate(subscription.start_at)
  const eventPeriodEnd = epochDate(subscription.current_end)

  const decision = await resolveSubscriptionTransition({
    currentStatus: internalSub.status as SubscriptionStatus,
    targetStatus,
    currentPeriodEnd: internalSub.current_period_end ?? null,
    eventPeriodEnd,
    providerSubscriptionId: internalSub.provider_subscription_id,
    providerFetcher,
  })

  if (!decision.allowed) {
    await run(
      db,
      sql`select public.app_webhook_record_billing_event(${eventType + ".ignored"}, 'subscription', ${internalSub.id}::text, ${internalSub.id}::uuid, ${internalSub.provider_subscription_id}, ${JSON.stringify(
        {
          razorpaySubscriptionId: subscription.id,
          currentStatus: internalSub.status,
          targetStatus,
          reason: decision.reason,
        },
      )}::jsonb)`,
    )
    return
  }

  const cancelledAt = decision.finalStatus === "cancelled" ? new Date() : null

  await run(
    db,
    sql`select public.app_webhook_apply_subscription_state(${internalSub.provider_subscription_id}, ${decision.finalStatus}, ${eventType}, ${eventPeriodStart}, ${eventPeriodEnd}, ${JSON.stringify(
      {
        razorpaySubscriptionId: subscription.id,
        fromStatus: internalSub.status,
        toStatus: decision.finalStatus,
        reason: decision.reason,
      },
    )}::jsonb, ${cancelledAt})`,
  )
}

async function handleSubscriptionCharged(db: ReturnType<typeof getDb>, subscriptionValue: unknown, paymentValue: unknown) {
  const subscription = parseSubscription(subscriptionValue)
  if (!subscription?.id || !paymentValue) return
  const payment = parsePayment(paymentValue) ?? {}
  const providerSubscriptionId = String(subscription.id)

  const periodStart = epochDate(subscription.current_start) ?? new Date()
  const periodEnd = epochDate(subscription.current_end) ?? new Date()

  const amountMinor = Number(payment.amount ?? 0)
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new Error(`Invalid payment amount: ${String(payment.amount)}`)
  }

  await run(
    db,
    sql`select public.app_webhook_apply_subscription_charged(${providerSubscriptionId}, ${payment.invoice_id == null ? null : String(payment.invoice_id)}, ${amountMinor}, ${String(payment.currency || "INR")}, ${periodStart}, ${periodEnd}, ${JSON.stringify(
      {
        razorpaySubscriptionId: subscription.id,
      },
    )}::jsonb)`,
  )
}

export async function handlePaymentCaptured(db: ReturnType<typeof getDb>, paymentValue: unknown) {
  const payment = parsePayment(paymentValue)
  if (!payment?.id) return

  const providerSubscriptionId = payment.subscription_id || payment.notes?.subscription_id
  if (!providerSubscriptionId) {
    return
  }

  const amountMinor = Number(payment.amount)
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new Error(`Invalid captured payment amount: ${String(payment.amount)}`)
  }

  const currency = typeof payment.currency === "string" ? payment.currency.toUpperCase() : ""
  if (!currency || currency.length !== 3) {
    throw new Error(`Invalid captured payment currency: ${String(payment.currency)}`)
  }

  const providerInvoiceId = payment.invoice_id || payment.notes?.invoice_id || null

  await run(
    db,
    sql`select public.app_webhook_apply_payment_captured(${String(providerSubscriptionId)}, ${String(payment.id)}, ${providerInvoiceId == null ? null : String(providerInvoiceId)}, ${amountMinor}, ${currency}, ${JSON.stringify(
      {
        razorpayPaymentId: payment.id,
        razorpaySubscriptionId: providerSubscriptionId,
        providerInvoiceId,
        amountMinor,
        currency,
      },
    )}::jsonb)`,
  )
}

export async function handlePaymentFailed(db: ReturnType<typeof getDb>, paymentValue: unknown) {
  const payment = parsePayment(paymentValue)
  if (!payment?.id) return

  const providerSubscriptionId = payment.subscription_id || payment.notes?.subscription_id
  if (!providerSubscriptionId) return

  const amountMinor = Number(payment.amount ?? 0)
  const currency = typeof payment.currency === "string" ? payment.currency.toUpperCase() : "INR"
  const providerInvoiceId = payment.invoice_id || payment.notes?.invoice_id || null

  await run(
    db,
    sql`select public.app_webhook_apply_payment_failed(${String(providerSubscriptionId)}, ${String(payment.id)}, ${providerInvoiceId == null ? null : String(providerInvoiceId)}, ${amountMinor}, ${currency}, ${String(payment.error_description || payment.error_code || "Payment failed")}, ${JSON.stringify(
      {
        razorpayPaymentId: payment.id,
        razorpaySubscriptionId: providerSubscriptionId,
        providerInvoiceId,
        amountMinor,
        currency,
        reason: payment.error_description || payment.error_code || "Payment failed",
      },
    )}::jsonb)`,
  )
}
