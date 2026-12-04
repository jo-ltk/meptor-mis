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
import { eq, and } from "drizzle-orm"
import { getDb } from "@/db"
import {
  billingWebhookEvents,
  billingEvents,
  organisationSubscriptions,
  billingPayments,
  billingInvoices,
} from "@/db/schema"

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
      // Provider state cannot be retrieved — fall back to safe local policy:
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
 * - Uses ON CONFLICT DO NOTHING for concurrent duplicate deliveries.
 * - Allows retrying events that previously failed.
 * - Updates status to 'processed' on success or 'failed' on error.
 */
export async function processRazorpayWebhookEvent(params: {
  db: ReturnType<typeof getDb>
  eventId: string
  payload: any
  providerFetcher?: ProviderSubscriptionFetcher | null
}): Promise<WebhookProcessResult> {
  const { db, eventId, payload, providerFetcher } = params
  const eventType: string = payload.event ?? "unknown"

  // Attempt atomic insert as 'processing'
  const inserted = await db
    .insert(billingWebhookEvents)
    .values({
      provider: "razorpay",
      providerEventId: eventId,
      eventType,
      payloadJson: JSON.stringify(payload),
      status: "processing",
      receivedAt: new Date(),
    })
    .onConflictDoNothing({
      target: [billingWebhookEvents.provider, billingWebhookEvents.providerEventId],
    })
    .returning({ id: billingWebhookEvents.id })

  let webhookRecordId: string

  if (inserted.length === 0) {
    // Already exists: check if it's processed/processing or failed (retryable)
    const [existing] = await db
      .select()
      .from(billingWebhookEvents)
      .where(
        and(
          eq(billingWebhookEvents.provider, "razorpay"),
          eq(billingWebhookEvents.providerEventId, eventId)
        )
      )
      .limit(1)

    if (!existing) {
      return { status: "duplicate", eventId, eventType }
    }

    if (existing.status === "processed" || existing.status === "processing") {
      return { status: "duplicate", eventId, eventType }
    }

    // Status is 'failed' — claim for retry
    webhookRecordId = existing.id
    await db
      .update(billingWebhookEvents)
      .set({
        status: "processing",
        errorMessage: null,
      })
      .where(eq(billingWebhookEvents.id, webhookRecordId))
  } else {
    webhookRecordId = inserted[0].id
  }

  try {
    await dispatchRazorpayEvent(db, payload, providerFetcher)

    await db
      .update(billingWebhookEvents)
      .set({
        status: "processed",
        processedAt: new Date(),
      })
      .where(eq(billingWebhookEvents.id, webhookRecordId))

    return { status: "processed", eventId, eventType }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await db
      .update(billingWebhookEvents)
      .set({
        status: "failed",
        errorMessage: message,
      })
      .where(eq(billingWebhookEvents.id, webhookRecordId))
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

async function handleSubscriptionStateChange(
  db: ReturnType<typeof getDb>,
  subscription: any,
  targetStatus: SubscriptionStatus,
  eventType: string,
  providerFetcher?: ProviderSubscriptionFetcher | null
) {
  if (!subscription?.id) return

  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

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
    currentPeriodEnd: internalSub.currentPeriodEnd ?? null,
    eventPeriodEnd,
    providerSubscriptionId: internalSub.providerSubscriptionId,
    providerFetcher,
  })

  if (!decision.allowed) {
    // Record ignored stale/out-of-order transition in audit log
    await db.insert(billingEvents).values({
      eventType: `${eventType}.ignored`,
      entityType: "subscription",
      entityId: internalSub.id,
      organisationId: internalSub.organisationId,
      detailsJson: JSON.stringify({
        razorpaySubscriptionId: subscription.id,
        currentStatus: internalSub.status,
        targetStatus,
        reason: decision.reason,
      }),
    })
    return
  }

  const updateFields: Record<string, unknown> = {
    status: decision.finalStatus,
    updatedAt: new Date(),
  }

  if (eventPeriodStart) updateFields.currentPeriodStart = eventPeriodStart
  if (eventPeriodEnd) updateFields.currentPeriodEnd = eventPeriodEnd
  if (decision.finalStatus === "cancelled" && !internalSub.cancelledAt) {
    updateFields.cancelledAt = new Date()
  }

  await db
    .update(organisationSubscriptions)
    .set(updateFields)
    .where(eq(organisationSubscriptions.id, internalSub.id))

  await db.insert(billingEvents).values({
    eventType,
    entityType: "subscription",
    entityId: internalSub.id,
    organisationId: internalSub.organisationId,
    detailsJson: JSON.stringify({
      razorpaySubscriptionId: subscription.id,
      fromStatus: internalSub.status,
      toStatus: decision.finalStatus,
      reason: decision.reason,
    }),
  })
}

async function handleSubscriptionCharged(
  db: ReturnType<typeof getDb>,
  subscription: any,
  payment: any
) {
  if (!subscription?.id || !payment) return

  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

  if (!internalSub) return

  // Do not reactivate or create open invoices for terminal subscriptions
  if (TERMINAL_SUBSCRIPTION_STATES.has(internalSub.status as SubscriptionStatus)) {
    return
  }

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

  const [invoice] = await db
    .insert(billingInvoices)
    .values({
      organisationId: internalSub.organisationId,
      subscriptionId: internalSub.id,
      providerInvoiceId: payment.invoice_id ?? null,
      invoiceNumber: `INV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      status: "open",
      subtotalMinor: amountMinor,
      taxMinor: 0,
      totalMinor: amountMinor,
      currency: payment.currency || "INR",
      periodStart,
      periodEnd,
      dueDate: periodEnd,
    })
    .onConflictDoNothing()
    .returning()

  if (invoice) {
    await db.insert(billingEvents).values({
      eventType: "subscription.charged",
      entityType: "subscription",
      entityId: internalSub.id,
      organisationId: internalSub.organisationId,
      detailsJson: JSON.stringify({
        razorpaySubscriptionId: subscription.id,
        invoiceId: invoice.id,
      }),
    })
  }
}

export async function handlePaymentCaptured(db: ReturnType<typeof getDb>, payment: any) {
  if (!payment?.id) return

  const providerSubscriptionId = payment.subscription_id || payment.notes?.subscription_id
  if (!providerSubscriptionId) {
    return
  }

  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, providerSubscriptionId))
    .limit(1)

  if (!internalSub) {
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

  await db.transaction(async (tx) => {
    // Idempotency: check if payment already recorded
    const [existingPayment] = await tx
      .select()
      .from(billingPayments)
      .where(
        and(
          eq(billingPayments.provider, "razorpay"),
          eq(billingPayments.providerPaymentId, payment.id)
        )
      )
      .limit(1)

    if (existingPayment) {
      return
    }

    let invoiceId: string

    if (providerInvoiceId) {
      const [existingInvoice] = await tx
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.providerInvoiceId, providerInvoiceId))
        .limit(1)

      if (existingInvoice) {
        // Validate currency & amount against existing invoice
        if (existingInvoice.currency !== currency) {
          throw new Error(
            `Currency mismatch: invoice ${existingInvoice.currency} vs payment ${currency}`
          )
        }
        if (existingInvoice.totalMinor !== amountMinor) {
          throw new Error(
            `Amount mismatch: invoice ${existingInvoice.totalMinor} vs payment ${amountMinor}`
          )
        }
        invoiceId = existingInvoice.id
        await tx
          .update(billingInvoices)
          .set({ status: "paid", updatedAt: new Date() })
          .where(eq(billingInvoices.id, invoiceId))
      } else {
        const [newInvoice] = await tx
          .insert(billingInvoices)
          .values({
            organisationId: internalSub.organisationId,
            subscriptionId: internalSub.id,
            providerInvoiceId,
            invoiceNumber: `INV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            status: "paid",
            subtotalMinor: amountMinor,
            taxMinor: 0,
            totalMinor: amountMinor,
            currency,
            periodStart: internalSub.currentPeriodStart || new Date(),
            periodEnd: internalSub.currentPeriodEnd || new Date(),
            dueDate: internalSub.currentPeriodEnd || new Date(),
          })
          .returning()
        invoiceId = newInvoice.id
      }
    } else {
      const [newInvoice] = await tx
        .insert(billingInvoices)
        .values({
          organisationId: internalSub.organisationId,
          subscriptionId: internalSub.id,
          invoiceNumber: `INV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          status: "paid",
          subtotalMinor: amountMinor,
          taxMinor: 0,
          totalMinor: amountMinor,
          currency,
          periodStart: internalSub.currentPeriodStart || new Date(),
          periodEnd: internalSub.currentPeriodEnd || new Date(),
          dueDate: internalSub.currentPeriodEnd || new Date(),
        })
        .returning()
      invoiceId = newInvoice.id
    }

    await tx
      .insert(billingPayments)
      .values({
        organisationId: internalSub.organisationId,
        invoiceId,
        provider: "razorpay",
        providerPaymentId: payment.id,
        idempotencyKey: `razorpay:${payment.id}`,
        amountMinor,
        currency,
        status: "succeeded",
      })
      .onConflictDoNothing({
        target: [billingPayments.provider, billingPayments.providerPaymentId],
      })

    await tx.insert(billingEvents).values({
      eventType: "payment.captured",
      entityType: "payment",
      entityId: payment.id,
      organisationId: internalSub.organisationId,
      detailsJson: JSON.stringify({
        razorpayPaymentId: payment.id,
        razorpaySubscriptionId: providerSubscriptionId,
        invoiceId,
        amountMinor,
        currency,
      }),
    })
  })
}

export async function handlePaymentFailed(db: ReturnType<typeof getDb>, payment: any) {
  if (!payment?.id) return

  const providerSubscriptionId = payment.subscription_id || payment.notes?.subscription_id
  if (!providerSubscriptionId) return

  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, providerSubscriptionId))
    .limit(1)

  if (!internalSub) return

  const amountMinor = Number(payment.amount ?? 0)
  const currency = typeof payment.currency === "string" ? payment.currency.toUpperCase() : "INR"
  const providerInvoiceId = payment.invoice_id || payment.notes?.invoice_id || null

  await db.transaction(async (tx) => {
    const [existingPayment] = await tx
      .select()
      .from(billingPayments)
      .where(
        and(
          eq(billingPayments.provider, "razorpay"),
          eq(billingPayments.providerPaymentId, payment.id)
        )
      )
      .limit(1)

    if (existingPayment) {
      // Never overwrite a succeeded payment with a failed one
      return
    }

    let invoiceId: string | undefined

    if (providerInvoiceId) {
      const [existingInvoice] = await tx
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.providerInvoiceId, providerInvoiceId))
        .limit(1)

      if (existingInvoice) {
        invoiceId = existingInvoice.id
        // Never mark an already-paid invoice as open/failed
      } else {
        const [newInvoice] = await tx
          .insert(billingInvoices)
          .values({
            organisationId: internalSub.organisationId,
            subscriptionId: internalSub.id,
            providerInvoiceId,
            invoiceNumber: `INV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            status: "open",
            subtotalMinor: amountMinor,
            taxMinor: 0,
            totalMinor: amountMinor,
            currency,
            periodStart: internalSub.currentPeriodStart || new Date(),
            periodEnd: internalSub.currentPeriodEnd || new Date(),
            dueDate: internalSub.currentPeriodEnd || new Date(),
          })
          .returning()
        invoiceId = newInvoice.id
      }
    } else {
      const [newInvoice] = await tx
        .insert(billingInvoices)
        .values({
          organisationId: internalSub.organisationId,
          subscriptionId: internalSub.id,
          invoiceNumber: `INV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          status: "open",
          subtotalMinor: amountMinor,
          taxMinor: 0,
          totalMinor: amountMinor,
          currency,
          periodStart: internalSub.currentPeriodStart || new Date(),
          periodEnd: internalSub.currentPeriodEnd || new Date(),
          dueDate: internalSub.currentPeriodEnd || new Date(),
        })
        .returning()
      invoiceId = newInvoice.id
    }

    if (invoiceId) {
      await tx
        .insert(billingPayments)
        .values({
          organisationId: internalSub.organisationId,
          invoiceId,
          provider: "razorpay",
          providerPaymentId: payment.id,
          idempotencyKey: `razorpay:${payment.id}`,
          amountMinor,
          currency,
          status: "failed",
          failureReason: payment.error_description || payment.error_code || "Payment failed",
        })
        .onConflictDoNothing({
          target: [billingPayments.provider, billingPayments.providerPaymentId],
        })
    }

    await tx.insert(billingEvents).values({
      eventType: "payment.failed",
      entityType: "payment",
      entityId: payment.id,
      organisationId: internalSub.organisationId,
      detailsJson: JSON.stringify({
        razorpayPaymentId: payment.id,
        razorpaySubscriptionId: providerSubscriptionId,
        invoiceId,
        amountMinor,
        currency,
        reason: payment.error_description || payment.error_code || "Payment failed",
      }),
    })
  })
}
