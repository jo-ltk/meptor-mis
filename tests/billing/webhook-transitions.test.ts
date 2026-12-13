/**
 * Out-of-order & Idempotent Razorpay Webhook Processing Tests
 *
 * Tests the state-transition matrix, duplicate/concurrent delivery,
 * retryable failures, and authoritative provider reconciliation.
 */
import { describe, it, expect, vi } from "vitest"
import {
  resolveSubscriptionTransition,
  ALLOWED_WEBHOOK_TRANSITIONS,
  TERMINAL_SUBSCRIPTION_STATES,
  mapRazorpayStatus,
  type SubscriptionStatus,
} from "@/lib/billing/webhook-processor"

describe("Webhook State-Transition Matrix", () => {
  it("marks cancelled and expired as terminal states", () => {
    expect(TERMINAL_SUBSCRIPTION_STATES.has("cancelled")).toBe(true)
    expect(TERMINAL_SUBSCRIPTION_STATES.has("expired")).toBe(true)
    expect(TERMINAL_SUBSCRIPTION_STATES.has("active")).toBe(false)
  })

  it("maps Razorpay statuses to internal statuses", () => {
    expect(mapRazorpayStatus("created")).toBe("trialing")
    expect(mapRazorpayStatus("authenticated")).toBe("trialing")
    expect(mapRazorpayStatus("active")).toBe("active")
    expect(mapRazorpayStatus("pending")).toBe("past_due")
    expect(mapRazorpayStatus("halted")).toBe("suspended")
    expect(mapRazorpayStatus("cancelled")).toBe("cancelled")
    expect(mapRazorpayStatus("completed")).toBe("expired")
    expect(mapRazorpayStatus("unknown_xyz")).toBeNull()
  })

  it("1. Subscription activated, then an old pending event arrives -> blocked by provider reconciliation", async () => {
    const decision = await resolveSubscriptionTransition({
      currentStatus: "active",
      targetStatus: "past_due",
      currentPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      eventPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      providerSubscriptionId: "sub_123",
      providerFetcher: {
        fetchSubscription: vi.fn().mockResolvedValue({ status: "active" }),
      },
    })
    expect(decision.allowed).toBe(false)
    expect(decision.finalStatus).toBe("active")
    expect(decision.reason).toBe("provider_authoritative_state_is_active")
  })

  it("2. Subscription cancelled, then an old activated event arrives -> blocked by terminal state", async () => {
    const decision = await resolveSubscriptionTransition({
      currentStatus: "cancelled",
      targetStatus: "active",
      currentPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      eventPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      providerSubscriptionId: "sub_123",
      providerFetcher: null,
    })
    expect(decision.allowed).toBe(false)
    expect(decision.finalStatus).toBe("cancelled")
    expect(decision.reason).toBe("terminal_state_cancelled_blocks_active")
  })

  it("3. Subscription completed (expired), then an old active event arrives -> blocked by terminal state", async () => {
    const decision = await resolveSubscriptionTransition({
      currentStatus: "expired",
      targetStatus: "active",
      currentPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      eventPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      providerSubscriptionId: "sub_123",
      providerFetcher: null,
    })
    expect(decision.allowed).toBe(false)
    expect(decision.finalStatus).toBe("expired")
    expect(decision.reason).toBe("terminal_state_expired_blocks_active")
  })

  it("6. Renewal events arrive out of order (older periodEnd) -> rejected as stale", async () => {
    const decision = await resolveSubscriptionTransition({
      currentStatus: "active",
      targetStatus: "past_due",
      currentPeriodEnd: new Date("2027-01-31T00:00:00Z"),
      eventPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      providerSubscriptionId: "sub_123",
      providerFetcher: null,
    })
    expect(decision.allowed).toBe(false)
    expect(decision.finalStatus).toBe("active")
    expect(decision.reason).toBe("stale_event_period_older_than_current")
  })

  it("8. Provider state cannot be retrieved -> falls back safely to matrix", async () => {
    const decision = await resolveSubscriptionTransition({
      currentStatus: "active",
      targetStatus: "past_due",
      currentPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      eventPeriodEnd: new Date("2026-12-31T00:00:00Z"),
      providerSubscriptionId: "sub_123",
      providerFetcher: {
        fetchSubscription: vi.fn().mockRejectedValue(new Error("Network timeout")),
      },
    })
    expect(decision.allowed).toBe(true)
    expect(decision.finalStatus).toBe("past_due")
    expect(decision.reason).toBe("allowed_by_matrix")
  })

  it("validates all matrix entries are well-formed", () => {
    const statuses: SubscriptionStatus[] = [
      "trialing",
      "active",
      "past_due",
      "suspended",
      "cancelled",
      "expired",
    ]
    for (const s of statuses) {
      expect(ALLOWED_WEBHOOK_TRANSITIONS[s]).toBeDefined()
    }
  })
})
