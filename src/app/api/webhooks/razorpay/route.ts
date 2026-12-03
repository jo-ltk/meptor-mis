/**
 * Razorpay webhook endpoint.
 *
 * Processes webhook events from Razorpay for subscription billing.
 *
 * Security:
 * - Verifies HMAC-SHA256 signature using raw request body
 * - Uses constant-time comparison to prevent timing attacks
 * - Deduplicates events using X-Razorpay-Event-Id header
 * - Records all events for audit trail
 *
 * Supported events:
 * - subscription.created
 * - subscription.authenticated
 * - subscription.activated
 * - subscription.charged
 * - subscription.pending
 * - subscription.halted
 * - subscription.cancelled
 * - subscription.completed
 * - payment.captured
 * - payment.failed
 */
import { NextRequest, NextResponse } from "next/server"
import { getDb } from "@/db"
import {
  billingWebhookEvents,
  billingEvents,
  organisationSubscriptions,
  billingPayments,
  billingInvoices,
} from "@/db/schema"
import { eq, desc } from "drizzle-orm"
import { getRazorpayAdapter } from "@/lib/billing"

export async function POST(request: NextRequest) {
  try {
    // Get raw body for signature verification
    const rawBody = await request.text()
    const signature = request.headers.get("x-razorpay-signature")
    const eventId = request.headers.get("x-razorpay-event-id")

    if (!signature) {
      console.error("Razorpay webhook missing signature")
      return NextResponse.json({ error: "Missing signature" }, { status: 400 })
    }

    if (!eventId) {
      console.error("Razorpay webhook missing event ID")
      return NextResponse.json({ error: "Missing event ID" }, { status: 400 })
    }

    const db = getDb()

    // Check for duplicate event (idempotency)
    const [existingEvent] = await db
      .select()
      .from(billingWebhookEvents)
      .where(eq(billingWebhookEvents.providerEventId, eventId))
      .limit(1)

    if (existingEvent) {
      console.log(`Duplicate Razorpay webhook event: ${eventId}`)
      return NextResponse.json({ status: "duplicate" }, { status: 200 })
    }

    // Verify signature
    const adapter = getRazorpayAdapter()
    if (!adapter) {
      console.error("Razorpay adapter not configured")
      return NextResponse.json({ error: "Provider not configured" }, { status: 500 })
    }

    const headers: Record<string, string> = {}
    request.headers.forEach((value, key) => {
      headers[key] = value
    })

    const isValid = adapter.verifyWebhookSignature(rawBody, signature, headers)
    if (!isValid) {
      console.error("Invalid Razorpay webhook signature")
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
    }

    // Parse the payload
    const payload = JSON.parse(rawBody)
    const eventType = payload.event
    const account = payload.account_id

    // Record the webhook event
    await db.insert(billingWebhookEvents).values({
      provider: "razorpay",
      providerEventId: eventId,
      eventType,
      payloadJson: JSON.stringify(payload),
      status: "processed",
      receivedAt: new Date(),
      processedAt: new Date(),
    })

    // Process the event
    await processRazorpayEvent(db, payload)

    console.log(`Processed Razorpay webhook event: ${eventType} (${eventId})`)
    return NextResponse.json({ status: "processed" }, { status: 200 })
  } catch (error) {
    console.error("Error processing Razorpay webhook:", error)
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 })
  }
}

async function processRazorpayEvent(db: ReturnType<typeof getDb>, payload: any) {
  const eventType = payload.event
  const payloadEntity = payload.payload

  // Map Razorpay events to internal processing
  switch (eventType) {
    case "subscription.created":
    case "subscription.authenticated":
    case "subscription.activated":
      // Subscription was created or activated
      await handleSubscriptionActivated(db, payloadEntity.subscription)
      break

    case "subscription.charged":
      // Subscription was charged successfully
      await handleSubscriptionCharged(db, payloadEntity.subscription, payloadEntity.payment)
      break

    case "subscription.pending":
      // Subscription payment is pending
      await handleSubscriptionPending(db, payloadEntity.subscription)
      break

    case "subscription.halted":
      // Subscription was halted due to failed payment
      await handleSubscriptionHalted(db, payloadEntity.subscription)
      break

    case "subscription.cancelled":
      // Subscription was cancelled
      await handleSubscriptionCancelled(db, payloadEntity.subscription)
      break

    case "subscription.completed":
      // Subscription completed all billing cycles
      await handleSubscriptionCompleted(db, payloadEntity.subscription)
      break

    case "payment.captured":
      // Payment was captured
      await handlePaymentCaptured(db, payloadEntity.payment)
      break

    case "payment.failed":
      // Payment failed
      await handlePaymentFailed(db, payloadEntity.payment)
      break

    default:
      console.log(`Unhandled Razorpay event type: ${eventType}`)
  }
}

async function handleSubscriptionActivated(db: ReturnType<typeof getDb>, subscription: any) {
  // Find the internal subscription by provider subscription ID
  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

  if (!internalSub) {
    console.log(`No internal subscription found for Razorpay subscription: ${subscription.id}`)
    return
  }

  // Update subscription status to active
  await db
    .update(organisationSubscriptions)
    .set({
      status: "active",
      currentPeriodStart: new Date(subscription.start_at * 1000),
      currentPeriodEnd: new Date(subscription.current_end * 1000),
      updatedAt: new Date(),
    })
    .where(eq(organisationSubscriptions.id, internalSub.id))

  // Record billing event
  await db.insert(billingEvents).values({
    eventType: "subscription.activated",
    entityType: "subscription",
    entityId: internalSub.id,
    organisationId: internalSub.organisationId,
    detailsJson: JSON.stringify({ razorpaySubscriptionId: subscription.id }),
  })
}

async function handleSubscriptionCharged(db: ReturnType<typeof getDb>, subscription: any, payment: any) {
  // Find the internal subscription
  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

  if (!internalSub) {
    console.log(`No internal subscription found for Razorpay subscription: ${subscription.id}`)
    return
  }

  // Create invoice
  const [invoice] = await db
    .insert(billingInvoices)
    .values({
      organisationId: internalSub.organisationId,
      subscriptionId: internalSub.id,
      invoiceNumber: `INV-${Date.now()}`,
      status: "open",
      subtotalMinor: payment.amount,
      taxMinor: 0,
      totalMinor: payment.amount,
      currency: payment.currency,
      periodStart: new Date(subscription.current_start * 1000),
      periodEnd: new Date(subscription.current_end * 1000),
      dueDate: new Date(subscription.current_end * 1000),
    })
    .returning()

  // Record billing event
  await db.insert(billingEvents).values({
    eventType: "subscription.charged",
    entityType: "subscription",
    entityId: internalSub.id,
    organisationId: internalSub.organisationId,
    detailsJson: JSON.stringify({ razorpaySubscriptionId: subscription.id, invoiceId: invoice.id }),
  })
}

async function handleSubscriptionPending(db: ReturnType<typeof getDb>, subscription: any) {
  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

  if (!internalSub) return

  await db
    .update(organisationSubscriptions)
    .set({ status: "past_due", updatedAt: new Date() })
    .where(eq(organisationSubscriptions.id, internalSub.id))
}

async function handleSubscriptionHalted(db: ReturnType<typeof getDb>, subscription: any) {
  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

  if (!internalSub) return

  await db
    .update(organisationSubscriptions)
    .set({ status: "suspended", updatedAt: new Date() })
    .where(eq(organisationSubscriptions.id, internalSub.id))
}

async function handleSubscriptionCancelled(db: ReturnType<typeof getDb>, subscription: any) {
  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

  if (!internalSub) return

  await db
    .update(organisationSubscriptions)
    .set({
      status: "cancelled",
      cancelledAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(organisationSubscriptions.id, internalSub.id))
}

async function handleSubscriptionCompleted(db: ReturnType<typeof getDb>, subscription: any) {
  const [internalSub] = await db
    .select()
    .from(organisationSubscriptions)
    .where(eq(organisationSubscriptions.providerSubscriptionId, subscription.id))
    .limit(1)

  if (!internalSub) return

  await db
    .update(organisationSubscriptions)
    .set({ status: "expired", updatedAt: new Date() })
    .where(eq(organisationSubscriptions.id, internalSub.id))
}

async function handlePaymentCaptured(db: ReturnType<typeof getDb>, payment: any) {
  // Find invoice by payment ID (stored in metadata or a separate mapping)
  // For now, we'll create a payment record without invoice mapping
  // In production, you would look up the invoice from the subscription
  await db.insert(billingPayments).values({
    provider: "razorpay",
    organisationId: "", // Would need to look up from invoice
    invoiceId: "", // Would need to look up
    providerPaymentId: payment.id,
    amountMinor: payment.amount,
    currency: payment.currency,
    status: "succeeded",
    paymentMethod: payment.method,
    idempotencyKey: payment.id,
  })
}

async function handlePaymentFailed(db: ReturnType<typeof getDb>, payment: any) {
  // Record failed payment
  await db.insert(billingPayments).values({
    provider: "razorpay",
    organisationId: "", // Would need to look up
    invoiceId: "", // Would need to look up
    providerPaymentId: payment.id,
    amountMinor: payment.amount,
    currency: payment.currency,
    status: "failed",
    paymentMethod: payment.method,
    failureReason: payment.error_code || payment.error_description,
    idempotencyKey: payment.id,
  })
}
