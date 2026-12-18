import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import { OrganisationClient } from "@/app/(app)/dashboard/admin/organisation/organisation-client"
import { makeQueryClient } from "@/lib/query/api"

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/admin/organisation",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))

const overview = {
  name: "Example Organisation",
  slug: "example-organisation",
  status: "active",
  createdAt: "2025-01-01T00:00:00.000Z",
  memberCount: 2,
  pendingInvitationCount: null,
}

function renderPaymentsTab(role: "admin" | "viewer") {
  // The dashboard layout provides the query cache (billing data); the payments tab must still make no request.
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: makeQueryClient() },
      createElement(OrganisationClient, {
        overview,
        role,
        userName: "Example User",
        canManageMembers: role === "admin",
        canManageInvitations: role === "admin",
        isPlatformAdmin: false,
        membersPage: null,
        invitationsPage: null,
        initialTab: "payments",
      }),
    ),
  )
}

describe("organisation billing tabs (not offered in this release)", () => {
  afterEach(() => vi.restoreAllMocks())

  it("renders neither the billing nor the Razorpay tab, falls back to the overview, and makes no request", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    for (const role of ["admin", "viewer"] as const) {
      const markup = renderPaymentsTab(role)
      expect(markup).not.toContain("Plan and billing")
      expect(markup).not.toContain("Payments (Razorpay)")
      expect(markup).not.toContain("Coming soon")
      expect(markup).toContain("Organisation overview")
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
