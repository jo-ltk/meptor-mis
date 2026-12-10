/**
 * E2E tests for billing workflows (runs against isolated local PostgreSQL via test:e2e:pg).
 */
import { test, expect } from "@playwright/test"

test.describe("Billing Access Control & Routes", () => {
  test("unauthenticated user is rejected from billing APIs", async ({ request }) => {
    const subRes = await request.get("/api/organisations/current/billing/subscription")
    expect([401, 403]).toContain(subRes.status())

    const histRes = await request.get("/api/organisations/current/billing/history")
    expect([401, 403]).toContain(histRes.status())

    const adminRes = await request.get("/api/platform/billing/overview")
    expect([401, 403]).toContain(adminRes.status())

    const plansRes = await request.post("/api/platform/billing/plans", {
      data: { code: "unauth-plan", name: "Unauth", priceMinor: 1000 },
    })
    expect([401, 403]).toContain(plansRes.status())
  })

  test("unauthenticated user visiting /admin/billing is redirected to login", async ({ page }) => {
    await page.goto("/dashboard/admin/billing")
    await expect(page).toHaveURL(/\/(auth\/login|login|setup)/)
  })

  test("unauthenticated user visiting /admin/platform/billing is redirected to login", async ({ page }) => {
    await page.goto("/dashboard/admin/platform/billing")
    await expect(page).toHaveURL(/\/(auth\/login|login|setup)/)
  })

  test("Razorpay webhook rejects missing signature", async ({ request }) => {
    const res = await request.post("/api/webhooks/razorpay", {
      data: { event: "payment.captured" },
    })
    expect([400, 401]).toContain(res.status())
  })

  test("Razorpay webhook rejects invalid signature", async ({ request }) => {
    const res = await request.post("/api/webhooks/razorpay", {
      headers: {
        "x-razorpay-signature": "invalid-signature",
        "x-razorpay-event-id": `evt_e2e_invalid_${Date.now()}`,
      },
      data: { event: "payment.captured" },
    })
    expect([401, 500]).toContain(res.status())
  })
})
