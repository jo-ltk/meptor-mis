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
    createElement(QueryClientProvider, { client: makeQueryClient() }, createElement(OrganisationClient, {
      overview,
      role,
      userName: "Example User",
      canManageMembers: role === "admin",
      canManageInvitations: role === "admin",
      isPlatformAdmin: false,
      membersPage: null,
      invitationsPage: null,
      initialTab: "payments",
    })),
  )
}

describe("organisation payments placeholder", () => {
  afterEach(() => vi.restoreAllMocks())

  it("renders identical static content for admin and viewer without controls or requests", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const adminMarkup = renderPaymentsTab("admin")
    const viewerMarkup = renderPaymentsTab("viewer")
    const extractPanel = (markup: string) => {
      const panelStart = markup.indexOf("Online payments with Razorpay")
      const panelEnd = markup.indexOf("</section>", panelStart)
      return markup.slice(panelStart, panelEnd)
    }
    const adminPanel = extractPanel(adminMarkup)

    expect(adminMarkup).toContain("Coming soon")
    expect(viewerMarkup).toContain("Coming soon")
    expect(adminPanel).toContain("Card and UPI payments")
    expect(adminPanel).toContain("Automatic invoices")
    expect(adminPanel).toContain("Payment history")
    expect(adminPanel).toBe(extractPanel(viewerMarkup))
    expect(adminPanel).not.toMatch(/<(?:button|input|select|textarea|form|a)\b/i)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
