/**
 * Payment provider adapter interface.
 *
 * This abstraction allows the application to switch between payment providers
 * (Stripe, Razorpay, etc.) without changing the core billing logic.
 *
 * For India-based SaaS, Razorpay is the recommended primary provider due to:
 * - UPI AutoPay support
 * - Card e-mandates and bank mandates (eNACH)
 * - Built for Indian businesses with RBI compliance
 * - Support for 128+ currencies including INR
 *
 * Stripe can be added later for international customers if an invite is obtained.
 * See: https://acasalabs.com/blog/razorpay-vs-stripe-indian-saas/
 */

export type PaymentProvider = "stripe" | "razorpay" | "test"

export type CheckoutSessionStatus = "pending" | "completed" | "expired" | "cancelled"

export type SubscriptionStatus = "trialing" | "active" | "past_due" | "cancelled" | "expired" | "suspended"

export type InvoiceStatus = "draft" | "open" | "paid" | "void" | "uncollectible"

export type PaymentStatus = "pending" | "succeeded" | "failed" | "refunded"

export interface CheckoutSessionInput {
  organisationId: string
  planId: string
  customerEmail: string
  successUrl: string
  cancelUrl: string
  metadata?: Record<string, string>
}

export interface CheckoutSessionOutput {
  sessionId: string
  checkoutUrl: string
  status: CheckoutSessionStatus
}

export interface VerifyPaymentInput {
  sessionId: string
  organisationId: string
}

export interface VerifyPaymentOutput {
  success: boolean
  subscriptionId?: string
  customerId?: string
  error?: string
}

export interface SubscriptionInput {
  customerId: string
  planId: string
  trialDays?: number
  metadata?: Record<string, string>
}

export interface SubscriptionOutput {
  subscriptionId: string
  providerSubscriptionId: string
  status: SubscriptionStatus
  currentPeriodStart: Date
  currentPeriodEnd: Date
  trialEnd?: Date
}

export interface CancelSubscriptionInput {
  providerSubscriptionId: string
  cancelAtPeriodEnd?: boolean
}

export interface WebhookEventInput {
  rawBody: string
  signature: string
  headers: Record<string, string>
}

export interface WebhookEventOutput {
  eventType: string
  eventId: string
  data: unknown
  isValid: boolean
}

/**
 * Payment provider adapter interface.
 *
 * Implementations must:
 * - Use official provider SDKs or APIs
 * - Verify webhook signatures using the raw request body
 * - Validate amounts and currencies server-side
 * - Implement idempotent webhook processing
 * - Never expose secret keys to the browser
 * - Use sandbox/test mode only during development
 */
export interface PaymentProviderAdapter {
  readonly provider: PaymentProvider

  /**
   * Create a checkout session for new subscription or one-time payment.
   * Returns a URL where the customer can complete payment.
   */
  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSessionOutput>

  /**
   * Verify a payment after checkout completion.
   * This is called server-side after a successful client callback.
   * Never grant entitlements based solely on client-side success.
   */
  verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentOutput>

  /**
   * Create a subscription in the payment provider.
   */
  createSubscription(input: SubscriptionInput): Promise<SubscriptionOutput>

  /**
   * Fetch subscription status from provider.
   */
  fetchSubscriptionStatus(providerSubscriptionId: string): Promise<SubscriptionOutput | null>

  /**
   * Cancel or modify a subscription.
   */
  cancelSubscription(input: CancelSubscriptionInput): Promise<void>

  /**
   * Process an incoming webhook event.
   * Must verify signature and return idempotent result.
   */
  processWebhook(input: WebhookEventInput): Promise<WebhookEventOutput>

  /**
   * Verify webhook signature.
   * Throws if signature is invalid.
   */
  verifyWebhookSignature(rawBody: string, signature: string, headers: Record<string, string>): boolean
}

/**
 * Test adapter for development and testing.
 * Does not make real API calls or charges.
 */
export class TestPaymentAdapter implements PaymentProviderAdapter {
  readonly provider: PaymentProvider = "test"

  private sessions = new Map<string, CheckoutSessionOutput>()
  private subscriptions = new Map<string, SubscriptionOutput>()

  async createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSessionOutput> {
    void input
    const sessionId = `test_session_${Date.now()}`
    const session: CheckoutSessionOutput = {
      sessionId,
      checkoutUrl: `https://test.example.com/checkout/${sessionId}`,
      status: "pending",
    }
    this.sessions.set(sessionId, session)
    return session
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentOutput> {
    const session = this.sessions.get(input.sessionId)
    if (!session) {
      return { success: false, error: "Session not found" }
    }
    // Simulate successful payment
    const subscriptionId = `test_sub_${Date.now()}`
    const customerId = `test_cust_${input.organisationId}`
    return {
      success: true,
      subscriptionId,
      customerId,
    }
  }

  async createSubscription(input: SubscriptionInput): Promise<SubscriptionOutput> {
    void input
    const providerSubscriptionId = `test_sub_${Date.now()}`
    const now = new Date()
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) // 30 days
    const subscription: SubscriptionOutput = {
      subscriptionId: providerSubscriptionId,
      providerSubscriptionId,
      status: input.trialDays ? "trialing" : "active",
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      trialEnd: input.trialDays ? new Date(now.getTime() + input.trialDays * 24 * 60 * 60 * 1000) : undefined,
    }
    this.subscriptions.set(providerSubscriptionId, subscription)
    return subscription
  }

  async fetchSubscriptionStatus(providerSubscriptionId: string): Promise<SubscriptionOutput | null> {
    return this.subscriptions.get(providerSubscriptionId) || null
  }

  async cancelSubscription(input: CancelSubscriptionInput): Promise<void> {
    void input
    const subscription = this.subscriptions.get(input.providerSubscriptionId)
    if (subscription) {
      subscription.status = "cancelled"
    }
  }

  async processWebhook(input: WebhookEventInput): Promise<WebhookEventOutput> {
    void input
    // Test adapter doesn't verify signatures
    return {
      eventType: "test.event",
      eventId: `test_event_${Date.now()}`,
      data: {},
      isValid: true,
    }
  }

  verifyWebhookSignature(): boolean {
    // Test adapter always returns true
    return true
  }
}

/**
 * Get the payment provider adapter based on configuration.
 *
 * Returns a test adapter by default.
 * Production configuration should specify the real provider.
 */
export async function getPaymentProviderAdapter(): Promise<PaymentProviderAdapter> {
  const provider = (process.env.PAYMENT_PROVIDER as PaymentProvider) || "test"
  // P8.7: production must fail closed; never silently use the test adapter.
  if (process.env.NODE_ENV === "production" && (provider === "test" || !process.env.PAYMENT_PROVIDER)) {
    throw new Error(
      "PAYMENT_PROVIDER must be explicitly set to a real provider (e.g. razorpay) in production; test adapter is not allowed.",
    )
  }

  switch (provider) {
    case "test":
      return new TestPaymentAdapter()
    case "stripe":
      // TODO: Implement Stripe adapter when account is available
      throw new Error("Stripe adapter not yet implemented. Stripe is invite-only for new Indian businesses.")
    case "razorpay":
      // Dynamically import Razorpay adapter to avoid loading it unless needed
      const { getRazorpayAdapter } = await import("./razorpay-adapter")
      const razorpayAdapter = getRazorpayAdapter()
      if (!razorpayAdapter) {
        throw new Error("Razorpay credentials not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.")
      }
      return razorpayAdapter
    default:
      throw new Error(`Unknown payment provider: ${provider}`)
  }
}
