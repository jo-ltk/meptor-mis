/**
 * Razorpay webhook endpoint.
 *
 * Processes webhook events from Razorpay for subscription billing.
 *
 * Security:
 * - Verifies HMAC-SHA256 signature using raw request body
 * - Uses constant-time comparison to prevent timing attacks
 * - Deduplicates events using X-Razorpay-Event-Id header + DB unique constraint
 * - Prevents out-of-order/stale events from overwriting newer/terminal states
 * - Records all events for audit trail
 */
import { NextRequest, NextResponse } from "next/server"
import { getWebhookDb } from "@/db"
import { getRazorpayAdapter } from "@/lib/billing"
import { processRazorpayWebhookEvent } from "@/lib/billing/webhook-processor"
import { safeErrorFacts } from "@/lib/api"

const MAX_BODY_BYTES = 1024 * 1024

/** Reads the body but stops (returns null) once it exceeds the limit, so an unsigned caller cannot force a huge buffer. */
async function readBounded(request: NextRequest, limit: number): Promise<string | null> {
  if (!request.body) return ""
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

export async function POST(request: NextRequest) {
  try {
    // Get raw body for signature verification
    const declared = Number(request.headers.get("content-length") ?? 0)
    if (declared > MAX_BODY_BYTES) return NextResponse.json({ error: "Payload too large" }, { status: 413 })
    const rawBody = await readBounded(request, MAX_BODY_BYTES)
    if (rawBody === null) return NextResponse.json({ error: "Payload too large" }, { status: 413 })
    const signature = request.headers.get("x-razorpay-signature")
    const eventId = request.headers.get("x-razorpay-event-id")

    if (!signature) {
      return NextResponse.json({ error: "Missing signature" }, { status: 400 })
    }

    if (!eventId) {
      return NextResponse.json({ error: "Missing event ID" }, { status: 400 })
    }

    // Verify signature
    const adapter = getRazorpayAdapter()
    if (!adapter) {
      return NextResponse.json({ error: "Provider not configured" }, { status: 500 })
    }

    const headers: Record<string, string> = {}
    request.headers.forEach((value, key) => {
      headers[key] = value
    })

    const isValid = adapter.verifyWebhookSignature(rawBody, signature, headers)
    if (!isValid) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
    }

    let payload: unknown
    try {
      payload = JSON.parse(rawBody)
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 })
    }

    // Dedicated webhook role/connection (meptor_webhook). Signature was verified above against the raw body.
    const db = getWebhookDb()
    const result = await processRazorpayWebhookEvent({
      db,
      eventId,
      payload,
      providerFetcher: null,
    })

    return NextResponse.json({ status: result.status }, { status: 200 })
  } catch (error) {
    console.error("Error processing Razorpay webhook:", safeErrorFacts(error))
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 })
  }
}
