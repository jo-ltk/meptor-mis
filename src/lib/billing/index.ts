/**
 * SaaS Subscription Billing Module
 *
 * This module handles platform-level subscription billing, completely separate from
 * Business Development invoices (bd_invoices, bd_payments) which track invoices
 * Meptor sends to its clients for services rendered.
 *
 * Architecture:
 * - provider.ts: Payment provider adapter interface (Stripe, Razorpay, test)
 * - plans.ts: Subscription plan management (Free, Basic, Professional, Enterprise)
 * - subscriptions.ts: Subscription lifecycle (create, cancel, renew)
 * - entitlements.ts: Feature access and usage limit enforcement
 *
 * Payment Provider Decision:
 * - Razorpay is recommended for India-based SaaS (UPI AutoPay, card e-mandates, RBI compliance)
 * - Stripe is invite-only for new Indian businesses as of 2026
 * - Adapter interface allows easy switching between providers
 *
 * Security:
 * - All monetary values use integer minor units (no floating-point)
 * - Webhook signatures are verified using raw request body
 * - Entitlements are enforced server-side, not just in the UI
 * - Tenant isolation via PostgreSQL RLS (organisation_id)
 * - Platform admin access is separate from organisation roles
 */

export type { PaymentProvider, CheckoutSessionStatus, InvoiceStatus, PaymentStatus } from "./provider"
export type {
  CheckoutSessionInput,
  CheckoutSessionOutput,
  VerifyPaymentInput,
  VerifyPaymentOutput,
  SubscriptionInput,
  WebhookEventInput,
  WebhookEventOutput,
} from "./provider"
export { getPaymentProviderAdapter, TestPaymentAdapter, type PaymentProviderAdapter } from "./provider"
export { getRazorpayAdapter, RazorpayAdapter } from "./razorpay-adapter"

export * from "./plans"
export * from "./subscriptions"
export * from "./entitlements"
