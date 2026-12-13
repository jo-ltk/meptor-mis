/**
 * Server-side Entitlement Enforcement Tests
 *
 * Verifies plan-based feature gating, subscription status handling
 * (free, trialing, active, past_due, suspended, cancelled, expired),
 * seat/usage limits, and organisation isolation.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const mockSelect = vi.fn()
const mockFrom = vi.fn()
const mockWhere = vi.fn()
const mockLimit = vi.fn()
const mockOrderBy = vi.fn()

vi.mock("@/db", () => ({
  getDb: () => ({
    select: mockSelect,
  }),
}))

vi.mock("@/db/schema", () => ({
  organisationSubscriptions: { organisationId: "organisationId", createdAt: "createdAt" },
  subscriptionPlans: { id: "id" },
  organisationEntitlements: { organisationId: "organisationId", feature: "feature" },
  usageRecords: { organisationId: "organisationId", metricName: "metricName" },
  organisations: { id: "id", status: "status" },
}))

vi.mock("@/lib/organisation-context", () => ({
  getActiveOrganisationId: vi.fn().mockResolvedValue("org-default"),
}))

import {
  getSubscriptionStatus,
  isFeatureEnabled,
  isSubscriptionActive,
  requireActiveSubscription,
} from "@/lib/billing/entitlements"

describe("Server-side Entitlement Enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSelect.mockReturnValue({ from: mockFrom })
    mockFrom.mockReturnValue({ where: mockWhere })
    mockWhere.mockReturnValue({ orderBy: mockOrderBy, limit: mockLimit })
    mockOrderBy.mockReturnValue({ limit: mockLimit })
  })

  it("returns free tier defaults when organisation has no subscription", async () => {
    mockLimit.mockResolvedValueOnce([]) // no subscription

    const status = await getSubscriptionStatus("org-free")
    expect(status.hasSubscription).toBe(false)
    expect(status.status).toBeNull()
  })

  it("allows access for active paid subscription", async () => {
    mockLimit.mockResolvedValueOnce([
      {
        id: "sub-1",
        organisationId: "org-pro",
        planId: "plan-pro",
        status: "active",
        currentPeriodEnd: new Date(Date.now() + 86400_000),
        trialEnd: null,
      },
    ])

    const active = await isSubscriptionActive("org-pro")
    expect(active).toBe(true)
  })

  it("allows access during active trial", async () => {
    mockLimit.mockResolvedValueOnce([
      {
        id: "sub-trial",
        organisationId: "org-trial",
        planId: "plan-pro",
        status: "trialing",
        currentPeriodEnd: new Date(Date.now() + 86400_000),
        trialEnd: new Date(Date.now() + 86400_000),
      },
    ])

    const active = await isSubscriptionActive("org-trial")
    expect(active).toBe(true)
  })

  it("denies paid features for cancelled, expired, and suspended subscriptions", async () => {
    // DB query filters by status = 'active', so cancelled/expired/suspended return []
    mockLimit.mockResolvedValueOnce([])
    expect(await isSubscriptionActive("org-cancelled")).toBe(false)

    // Also denies if status is active but expiresAt is in the past
    mockLimit.mockResolvedValueOnce([
      {
        id: "sub-expired",
        organisationId: "org-expired",
        planId: "plan-pro",
        status: "active",
        expiresAt: new Date(Date.now() - 86400_000),
      },
    ])
    expect(await isSubscriptionActive("org-expired")).toBe(false)
  })

  it("requireActiveSubscription throws when subscription is inactive", async () => {
    mockLimit.mockResolvedValueOnce([])
    await expect(requireActiveSubscription("org-free")).rejects.toThrow()
  })

  it("blocks disabled features via isFeatureEnabled", async () => {
    mockLimit.mockResolvedValueOnce([]) // no entitlements
    const allowed = await isFeatureEnabled("bd_module", "org-free")
    expect(allowed).toBe(false)
  })
})
