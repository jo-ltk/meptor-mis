/**
 * E2E tests for billing workflows.
 *
 * These tests cover the complete billing journey using Playwright.
 * They require a running test server and staging database.
 *
 * To run: pnpm test:e2e e2e/billing.spec.ts
 *
 * Note: These tests are deferred until staging database access is available.
 * The test file is provided as a template for future E2E validation.
 */

import { test, expect } from "@playwright/test"

test.describe.skip("Platform Billing Administration", () => {
  test.beforeEach(async ({ page }) => {
    // Login as platform admin
    // await page.goto("/auth/login")
    // await page.fill('[name="email"]', "platform-admin@example.com")
    // await page.fill('[name="password"]', "test-password")
    // await page.click('button[type="submit"]')
    // await page.waitForURL("/admin")
  })

  test("platform admin views billing overview", async ({ page }) => {
    await page.goto("/admin/platform/billing")

    // Verify metrics are displayed
    await expect(page.locator("text=Total Organisations")).toBeVisible()
    await expect(page.locator("text=Active Subscriptions")).toBeVisible()
    await expect(page.locator("text=Monthly Recurring Revenue")).toBeVisible()
  })

  test("platform admin creates a plan", async ({ page }) => {
    await page.goto("/admin/platform/billing/plans")

    // Click create plan button
    await page.click('button:has-text("Create Plan")')

    // Fill plan details
    await page.fill('[name="code"]', "test-plan")
    await page.fill('[name="name"]', "Test Plan")
    await page.fill('[name="priceMinor"]', "1000")
    await page.selectOption('[name="interval"]', "monthly")

    // Submit
    await page.click('button:has-text("Create")')

    // Verify plan appears in list
    await expect(page.locator("text=Test Plan")).toBeVisible()
  })

  test("platform admin edits a plan", async ({ page }) => {
    await page.goto("/admin/platform/billing/plans")

    // Click edit on existing plan
    await page.click('button[aria-label="Edit plan"]')

    // Modify details
    await page.fill('[name="name"]', "Updated Test Plan")

    // Submit
    await page.click('button:has-text("Save")')

    // Verify plan name updated
    await expect(page.locator("text=Updated Test Plan")).toBeVisible()
  })

  test("platform admin archives an unused plan", async ({ page }) => {
    await page.goto("/admin/platform/billing/plans")

    // Click archive on unused plan
    await page.click('button[aria-label="Archive plan"]')

    // Confirm
    await page.click('button:has-text("Confirm")')

    // Verify plan status changed
    await expect(page.locator("text=Archived")).toBeVisible()
  })

  test("platform admin views all subscriptions", async ({ page }) => {
    await page.goto("/admin/platform/billing/subscriptions")

    // Verify subscriptions list is displayed
    await expect(page.locator("table")).toBeVisible()
  })

  test("platform admin views all invoices", async ({ page }) => {
    await page.goto("/admin/platform/billing/invoices")

    // Verify invoices list is displayed
    await expect(page.locator("table")).toBeVisible()
  })
})

test.describe.skip("Organisation Billing", () => {
  test.beforeEach(async ({ page }) => {
    // Login as organisation owner
    // await page.goto("/auth/login")
    // await page.fill('[name="email"]', "org-owner@example.com")
    // await page.fill('[name="password"]', "test-password")
    // await page.click('button[type="submit"]')
    // await page.waitForURL("/admin")
  })

  test("organisation owner views current subscription", async ({ page }) => {
    await page.goto("/admin/billing")

    // Verify subscription tab is displayed
    await expect(page.locator("text=Current Subscription")).toBeVisible()
  })

  test("organisation owner views available plans", async ({ page }) => {
    await page.goto("/admin/billing")

    // Click Plans tab
    await page.click('button:has-text("Plans")')

    // Verify plans are displayed
    await expect(page.locator("text=Available Plans")).toBeVisible()
  })

  test("organisation owner starts a subscription", async ({ page }) => {
    await page.goto("/admin/billing")

    // Click Plans tab
    await page.click('button:has-text("Plans")')

    // Click subscribe on a plan
    await page.click('button:has-text("Subscribe")')

    // Confirm dialog
    await page.click('button:has-text("Confirm")')

    // Verify subscription status changes
    await expect(page.locator("text=Subscription Active")).toBeVisible()
  })

  test("organisation owner views billing history", async ({ page }) => {
    await page.goto("/admin/billing")

    // Click History tab
    await page.click('button:has-text("History")')

    // Verify invoices/payments are displayed
    await expect(page.locator("text=Invoices")).toBeVisible()
  })

  test("organisation owner cancels subscription", async ({ page }) => {
    await page.goto("/admin/billing")

    // Click cancel subscription
    await page.click('button:has-text("Cancel Subscription")')

    // Select cancellation option
    await page.click('input[value="period_end"]')

    // Confirm
    await page.click('button:has-text("Confirm Cancellation")')

    // Verify cancellation status
    await expect(page.locator("text=Cancelling at period end")).toBeVisible()
  })
})

test.describe.skip("Tenant Isolation", () => {
  test("organisation B cannot access organisation A's invoices", async ({ page, context }) => {
    // Login as organisation B
    // await page.goto("/auth/login")
    // await page.fill('[name="email"]', "org-b@example.com")
    // await page.fill('[name="password"]', "test-password")
    // await page.click('button[type="submit"]')

    // Try to access organisation A's invoice directly by ID
    // await page.goto("/admin/billing/invoice/org-a-invoice-id")

    // Should be denied or redirected
    // await expect(page.locator("text=Access Denied")).toBeVisible()
  })

  test("organisation B cannot access organisation A's subscription", async ({ page }) => {
    // Login as organisation B
    // Try to access organisation A's subscription directly
    // Should be denied
  })

  test("normal users cannot access platform billing administration", async ({ page }) => {
    // Login as normal user (not platform admin)
    // Try to access /admin/platform/billing
    // Should be denied
  })

  test("unauthenticated users cannot access billing APIs", async ({ request }) => {
    // Try to call billing API without authentication
    // const response = await request.get("/api/organisations/current/billing/subscription")
    // expect(response.status()).toBe(401)
  })
})

test.describe.skip("Subscription Lifecycle", () => {
  test("subscription status updates correctly after payment", async ({ page }) => {
    // Start subscription
    // Simulate payment success via webhook
    // Verify status changes to active
  })

  test("subscription expiry is reflected correctly", async ({ page }) => {
    // Set subscription to expire soon
    // Wait for expiry
    // Verify status changes to expired
  })

  test("trial period ends correctly", async ({ page }) => {
    // Start trial subscription
    // Wait for trial end
    // Verify status changes to active or past_due based on payment
  })
})
