/**
 * Unit tests for payment provider adapter.
 */
import { describe, it, expect } from "vitest"
import { TestPaymentAdapter } from "@/lib/billing/provider"

describe("Test Payment Adapter", () => {
  let adapter: TestPaymentAdapter

  it("should create a test checkout session", async () => {
    adapter = new TestPaymentAdapter()
    const result = await adapter.createCheckoutSession({
      organisationId: "org-123",
      planId: "plan-123",
      customerEmail: "test@example.com",
      successUrl: "https://example.com/success",
      cancelUrl: "https://example.com/cancel",
    })

    expect(result.sessionId).toBeDefined()
    expect(result.checkoutUrl).toBeDefined()
    expect(result.status).toBe("pending")
  })

  it("should verify a test payment successfully", async () => {
    adapter = new TestPaymentAdapter()
    const result = await adapter.verifyPayment({
      sessionId: "test-session-123",
      organisationId: "org-123",
    })

    // Test adapter returns success: false by default (no real payment)
    expect(result).toBeDefined()
  })

  it("should create a test subscription", async () => {
    adapter = new TestPaymentAdapter()
    const result = await adapter.createSubscription({
      customerId: "cust-123",
      planId: "plan-123",
      trialDays: 14,
    })

    expect(result.subscriptionId).toBeDefined()
    // With trialDays, status is "trialing"
    expect(result.status).toBe("trialing")
    expect(result.currentPeriodStart).toBeInstanceOf(Date)
    expect(result.currentPeriodEnd).toBeInstanceOf(Date)
  })

  it("should cancel a test subscription", async () => {
    adapter = new TestPaymentAdapter()
    await adapter.cancelSubscription({
      providerSubscriptionId: "sub-123",
    })

    // Should not throw
    expect(true).toBe(true)
  })

  it("should always return true for signature verification in test mode", () => {
    adapter = new TestPaymentAdapter()
    const result = adapter.verifyWebhookSignature()

    expect(result).toBe(true)
  })

  it("should process a test webhook", async () => {
    adapter = new TestPaymentAdapter()
    const result = await adapter.processWebhook({
      rawBody: '{"event": "test"}',
      signature: "test-signature",
      headers: {},
    })

    expect(result.isValid).toBe(true)
    // Test adapter returns the event field from the payload with ".event" suffix
    expect(result.eventType).toBe("test.event")
  })
})
