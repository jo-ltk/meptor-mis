import { expect, test } from "@playwright/test"

test("staging admin authentication smoke", async ({ page, context }) => {
  const email = process.env.STAGING_QA_EMAIL
  const password = process.env.STAGING_QA_PASSWORD
  if (!email || !password) throw new Error("Staging credentials are required; no sign-in was attempted.")

  await page.goto("/login", { waitUntil: "domcontentloaded" })
  const emailField = page.locator("#email")
  const passwordField = page.locator("#password")
  await expect(emailField).toBeVisible()
  await expect(passwordField).toBeVisible()
  await emailField.fill(email)
  await passwordField.fill(password)

  const signInResponse = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname === "/api/auth/sign-in/email" && response.request().method() === "POST"
  })
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  const response = await signInResponse
  if (!response.ok()) throw new Error(`Staging sign-in failed: HTTP ${response.status()}.`)
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/)

  const sessionResponse = await context.request.get("/api/auth/get-session")
  if (!sessionResponse.ok()) throw new Error(`Staging session lookup failed: HTTP ${sessionResponse.status()}.`)
  const session = (await sessionResponse.json().catch(() => null)) as { user?: { email?: string; role?: string } } | null
  if (session?.user?.email !== email || session.user.role !== "admin")
    throw new Error("Staging session does not match the configured admin test account.")
})
