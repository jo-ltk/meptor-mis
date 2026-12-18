/**
 * Billing webhook idempotency, payment validation and entitlement limits —
 * unit tests that run without PostgreSQL (fake DB boundary).
 *
 * Tenant-isolation / RLS for the billing tables is NOT tested here: it needs
 * a real PostgreSQL with the restricted runtime role and is covered by
 * tests/pg/billing-rls.pg.test.ts (8 tests: runtime role has no RLS bypass,
 * missing/invalid org context exposes zero rows across all 7 tenant-owned
 * billing tables, org A cannot read/update/delete org B rows, context
 * switching, concurrent duplicate webhook delivery, payment-to-invoice
 * amount/currency mapping). Run it with the PG suite (pnpm test:pg).
 *
 * This file previously held 19 empty describe.skip templates for that RLS
 * coverage plus payment/webhook idempotency; the RLS templates were removed
 * as duplicates of the PG suite and the idempotency/payment cases are now
 * real assertions against src/lib/billing/webhook-processor.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

// Entitlements read through getDb().select()...; queue the rows each query returns.
const dbState = vi.hoisted(() => ({ rowsQueue: [] as unknown[][] }))

vi.mock("@/db", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => {
          const rows = dbState.rowsQueue.shift() ?? []
          return {
            limit: async () => rows,
            orderBy: () => ({ limit: async () => rows }),
            then: (resolve: (value: unknown[]) => void) => resolve(rows),
          }
        },
      }),
    }),
  }),
}))

vi.mock("@/db/schema", () => ({
  organisationSubscriptions: { organisationId: "organisationId", status: "status", createdAt: "createdAt" },
  organisationEntitlements: { organisationId: "organisationId", feature: "feature" },
}))

vi.mock("@/lib/session", () => ({ getCurrentUser: async () => null }))
vi.mock("@/lib/organisation-context", () => ({ resolveActiveOrganisation: async () => null }))

import { handlePaymentCaptured, handlePaymentFailed, processRazorpayWebhookEvent } from "@/lib/billing/webhook-processor"
import { checkUsageLimit, getOrganisationEntitlements, isFeatureEnabled } from "@/lib/billing/entitlements"

type FakeDb = Parameters<typeof processRazorpayWebhookEvent>[0]["db"]

/** Fake webhook DB: each execute() returns the next queued result and records the SQL. */
function fakeDb(results: unknown[] = []) {
  const queue = [...results]
  const execute = vi.fn(async (...args: unknown[]) => {
    void args
    return queue.shift() ?? []
  })
  return { db: { execute } as unknown as FakeDb, execute }
}

const sqlText = (execute: ReturnType<typeof vi.fn>, call: number) => JSON.stringify(execute.mock.calls[call][0])

const claimed = [{ id: "11111111-1111-4111-8111-111111111111", claim: "claimed" }]

describe("webhook event deduplication (unit, fake DB)", () => {
  it("duplicate claim short-circuits: no dispatch, no mark-processed", async () => {
    const { db, execute } = fakeDb([[{ id: claimed[0].id, claim: "duplicate" }]])
    const result = await processRazorpayWebhookEvent({
      db,
      eventId: "evt_dup",
      payload: { event: "payment.captured", payload: { payment: { entity: { id: "pay_1" } } } },
    })
    expect(result).toEqual({ status: "duplicate", eventId: "evt_dup", eventType: "payment.captured" })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(sqlText(execute, 0)).toContain("app_webhook_claim_event")
  })

  it("missing claim row is treated as duplicate, not processed", async () => {
    const { db, execute } = fakeDb([[]])
    const result = await processRazorpayWebhookEvent({ db, eventId: "evt_x", payload: { event: "payment.captured" } })
    expect(result.status).toBe("duplicate")
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it("claimed unknown event is acknowledged and marked processed", async () => {
    const { db, execute } = fakeDb([claimed, []])
    const result = await processRazorpayWebhookEvent({
      db,
      eventId: "evt_unknown",
      payload: { event: "order.paid", payload: {} },
    })
    expect(result).toEqual({ status: "processed", eventId: "evt_unknown", eventType: "order.paid" })
    expect(execute).toHaveBeenCalledTimes(2)
    expect(sqlText(execute, 1)).toContain("app_webhook_mark_event")
    expect(sqlText(execute, 1)).toContain("processed")
  })

  it("malformed payload gets eventType 'unknown' and still dedupes by event id", async () => {
    const { db, execute } = fakeDb([claimed, []])
    const result = await processRazorpayWebhookEvent({ db, eventId: "evt_bad", payload: "not-an-object" })
    expect(result).toEqual({ status: "processed", eventId: "evt_bad", eventType: "unknown" })
    expect(sqlText(execute, 0)).toContain("evt_bad")
  })

  it("dispatch failure marks the event failed (retryable) and rethrows", async () => {
    const { db, execute } = fakeDb([claimed, []])
    await expect(
      processRazorpayWebhookEvent({
        db,
        eventId: "evt_fail",
        payload: {
          event: "payment.captured",
          payload: { payment: { entity: { id: "pay_1", subscription_id: "sub_1", amount: 0, currency: "INR" } } },
        },
      }),
    ).rejects.toThrow("Invalid captured payment amount: 0")
    // claim + mark-failed only; the invalid payment never reaches the apply function
    expect(execute).toHaveBeenCalledTimes(2)
    expect(sqlText(execute, 1)).toContain("app_webhook_mark_event")
    expect(sqlText(execute, 1)).toContain("failed")
    expect(sqlText(execute, 1)).not.toContain("Invalid captured payment amount") // raw error text is never persisted
    expect(sqlText(execute, 1)).toContain("Error")
  })
})

describe("payment.captured / payment.failed validation", () => {
  it("captured payment via notes fallback, currency normalised to upper case", async () => {
    const { db, execute } = fakeDb([[]])
    await handlePaymentCaptured(db, {
      id: "pay_9",
      amount: 49900,
      currency: "inr",
      notes: { subscription_id: "sub_notes", invoice_id: "inv_notes" },
    })
    expect(execute).toHaveBeenCalledTimes(1)
    const sql = sqlText(execute, 0)
    expect(sql).toContain("app_webhook_apply_payment_captured")
    expect(sql).toContain("sub_notes")
    expect(sql).toContain("inv_notes")
    expect(sql).toContain("49900")
    expect(sql).toContain('"INR"')
  })

  it("captured payment without id or subscription is ignored without touching the DB", async () => {
    const { db, execute } = fakeDb()
    await handlePaymentCaptured(db, { amount: 100, currency: "INR", subscription_id: "sub_1" })
    await handlePaymentCaptured(db, { id: "pay_1", amount: 100, currency: "INR" })
    await handlePaymentCaptured(db, null)
    expect(execute).not.toHaveBeenCalled()
  })

  it.each([
    [{ id: "pay_1", subscription_id: "sub_1", amount: -5, currency: "INR" }, "Invalid captured payment amount: -5"],
    [{ id: "pay_1", subscription_id: "sub_1", amount: 10.5, currency: "INR" }, "Invalid captured payment amount: 10.5"],
    [{ id: "pay_1", subscription_id: "sub_1", amount: "abc", currency: "INR" }, "Invalid captured payment amount: abc"],
    [{ id: "pay_1", subscription_id: "sub_1", amount: 100, currency: "RUPEES" }, "Invalid captured payment currency: RUPEES"],
    [{ id: "pay_1", subscription_id: "sub_1", amount: 100 }, "Invalid captured payment currency: undefined"],
  ])("rejects invalid captured payment %# before any DB write", async (payment, message) => {
    const { db, execute } = fakeDb()
    await expect(handlePaymentCaptured(db, payment)).rejects.toThrow(message)
    expect(execute).not.toHaveBeenCalled()
  })

  it("failed payment records provider error description, defaulting amount/currency/reason", async () => {
    const { db, execute } = fakeDb([[], []])
    await handlePaymentFailed(db, {
      id: "pay_2",
      subscription_id: "sub_2",
      amount: 1000,
      currency: "usd",
      error_description: "Card declined",
      error_code: "BAD_REQUEST_ERROR",
    })
    expect(sqlText(execute, 0)).toContain("app_webhook_apply_payment_failed")
    expect(sqlText(execute, 0)).toContain("Card declined")
    expect(sqlText(execute, 0)).toContain('"USD"')

    await handlePaymentFailed(db, { id: "pay_3", notes: { subscription_id: "sub_3" } })
    expect(sqlText(execute, 1)).toContain("sub_3")
    expect(sqlText(execute, 1)).toContain('"INR"')
    expect(sqlText(execute, 1)).toContain("Payment failed")
  })
})

describe("subscription webhook dispatch", () => {
  const resolved = (status: string) => [
    {
      id: "22222222-2222-4222-8222-222222222222",
      organisation_id: "33333333-3333-4333-8333-333333333333",
      status,
      provider_subscription_id: "sub_1",
      current_period_start: null,
      current_period_end: null,
    },
  ]

  it("subscription.authenticated moves to trialing, never straight to active", async () => {
    const { db, execute } = fakeDb([claimed, resolved("trialing"), [], []])
    const result = await processRazorpayWebhookEvent({
      db,
      eventId: "evt_auth",
      payload: { event: "subscription.authenticated", payload: { subscription: { entity: { id: "sub_1" } } } },
    })
    expect(result.status).toBe("processed")
    expect(sqlText(execute, 1)).toContain("app_webhook_resolve_subscription")
    expect(sqlText(execute, 2)).toContain("app_webhook_apply_subscription_state")
    expect(sqlText(execute, 2)).toContain('"trialing"')
    expect(sqlText(execute, 2)).not.toContain('"active"')
  })

  it("stale activation for a cancelled subscription is recorded as ignored, state untouched", async () => {
    const { db, execute } = fakeDb([claimed, resolved("cancelled"), [], []])
    await processRazorpayWebhookEvent({
      db,
      eventId: "evt_stale",
      payload: { event: "subscription.activated", payload: { subscription: { entity: { id: "sub_1" } } } },
    })
    expect(sqlText(execute, 2)).toContain("app_webhook_record_billing_event")
    expect(sqlText(execute, 2)).toContain("terminal_state_cancelled_blocks_active")
    expect(sqlText(execute, 2)).not.toContain("app_webhook_apply_subscription_state")
  })

  it("unknown provider subscription is acknowledged without applying state", async () => {
    const { db, execute } = fakeDb([claimed, [], []])
    const result = await processRazorpayWebhookEvent({
      db,
      eventId: "evt_ghost",
      payload: { event: "subscription.cancelled", payload: { subscription: { entity: { id: "sub_ghost" } } } },
    })
    expect(result.status).toBe("processed")
    expect(execute).toHaveBeenCalledTimes(3) // claim, resolve (no row), mark processed
  })

  it("subscription.charged with a negative amount fails the event for retry", async () => {
    const { db, execute } = fakeDb([claimed, []])
    await expect(
      processRazorpayWebhookEvent({
        db,
        eventId: "evt_charge_bad",
        payload: {
          event: "subscription.charged",
          payload: {
            subscription: { entity: { id: "sub_1" } },
            payment: { entity: { id: "pay_1", amount: -100, currency: "INR" } },
          },
        },
      }),
    ).rejects.toThrow("Invalid payment amount: -100")
    expect(sqlText(execute, 1)).toContain("failed")
  })
})

describe("entitlement limits (unit, fake DB)", () => {
  beforeEach(() => {
    dbState.rowsQueue.length = 0
  })

  it("unauthenticated: free-tier defaults, only report export enabled", async () => {
    await expect(getOrganisationEntitlements()).resolves.toMatchObject({
      maxUsers: 1,
      aiEnabled: false,
      reportExportEnabled: true,
    })
    await expect(isFeatureEnabled("reportExportEnabled")).resolves.toBe(true)
    await expect(isFeatureEnabled("aiEnabled")).resolves.toBe(false)
  })

  it("unauthenticated usage limits throw at the free-tier cap, pass below it", async () => {
    await expect(checkUsageLimit("maxUsers", 0)).resolves.toBeUndefined()
    await expect(checkUsageLimit("maxUsers", 1)).rejects.toThrow("Free tier limit exceeded for maxUsers")
    await expect(checkUsageLimit("unlistedFeature", 9999)).resolves.toBeUndefined()
  })

  it("organisation rows map limitValue over enabled, empty rows fall back to free tier", async () => {
    dbState.rowsQueue.push([
      { feature: "maxUsers", enabled: true, limitValue: 25 },
      { feature: "aiEnabled", enabled: true, limitValue: null },
    ])
    await expect(getOrganisationEntitlements("org-1")).resolves.toEqual({ maxUsers: 25, aiEnabled: true })

    dbState.rowsQueue.push([])
    await expect(getOrganisationEntitlements("org-2")).resolves.toMatchObject({ maxUsers: 1, maxCandidates: 10 })
  })

  it("checkUsageLimit enforces the stored limit and ignores unlimited features", async () => {
    dbState.rowsQueue.push([{ feature: "maxUsers", enabled: true, limitValue: 3 }])
    await expect(checkUsageLimit("maxUsers", 2, "org-1")).resolves.toBeUndefined()

    dbState.rowsQueue.push([{ feature: "maxUsers", enabled: true, limitValue: 3 }])
    await expect(checkUsageLimit("maxUsers", 3, "org-1")).rejects.toThrow("Usage limit exceeded for maxUsers (3/3)")

    dbState.rowsQueue.push([{ feature: "maxUsers", enabled: true, limitValue: null }])
    await expect(checkUsageLimit("maxUsers", 9999, "org-1")).resolves.toBeUndefined()

    dbState.rowsQueue.push([])
    await expect(checkUsageLimit("maxUsers", 9999, "org-1")).resolves.toBeUndefined()
  })

  it("isFeatureEnabled: stored row wins, missing row defaults off except report export", async () => {
    dbState.rowsQueue.push([{ feature: "aiEnabled", enabled: true, limitValue: null }])
    await expect(isFeatureEnabled("aiEnabled", "org-1")).resolves.toBe(true)

    dbState.rowsQueue.push([{ feature: "aiEnabled", enabled: false, limitValue: null }])
    await expect(isFeatureEnabled("aiEnabled", "org-1")).resolves.toBe(false)

    dbState.rowsQueue.push([])
    await expect(isFeatureEnabled("aiEnabled", "org-1")).resolves.toBe(false)

    dbState.rowsQueue.push([])
    await expect(isFeatureEnabled("reportExportEnabled", "org-1")).resolves.toBe(true)
  })
})
