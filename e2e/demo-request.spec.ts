import { expect, test } from "@playwright/test"
import { siteConfig } from "../src/config/site"

// The request-demo form is hidden (it redirects to the self-serve sign-up) while siteConfig.leadForms is off.
test.skip(!siteConfig.leadForms, "lead forms are hidden")

test("demo confirmation follows Meptor light and dark theme tokens and fits mobile", async ({ page }) => {
  await page.route("**/api/demo-request", (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, received: true, emailStatus: "sent" }),
    }),
  )
  await page.goto("/request-demo")
  await page.getByLabel("Full name").fill("Alex Example")
  await page.getByLabel("Work email").fill("alex@example.com")
  await page.getByLabel("Company").fill("Example Co")
  await page.getByRole("button", { name: "Send request" }).click()
  await expect(page.getByRole("heading", { name: "Thanks, Alex." })).toBeVisible()

  const card = page.locator(".done-confirmed")
  const light = await card.evaluate((el) => ({
    background: getComputedStyle(el).backgroundColor,
    topBorder: getComputedStyle(el).borderTopColor,
  }))
  expect(light.background).toBe("rgb(255, 255, 255)")
  expect(light.topBorder).toBe("rgb(35, 56, 176)")

  await page.evaluate(() => document.documentElement.classList.add("dark"))
  const dark = await card.evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color }))
  expect(dark.background).toBe("rgb(18, 36, 29)")
  expect(dark.color).toBe("rgb(241, 240, 234)")

  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  expect(await card.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThanOrEqual(390)
})
