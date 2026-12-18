import { expect, test } from "@playwright/test"

const invalidSessionId = "00000000-0000-0000-0000-000000000000"

test("production QA admin authentication lifecycle", async ({ page, context, baseURL }) => {
  if (!baseURL) throw new Error("Production base URL is not configured.")
  const email = process.env.QA_EMAIL
  const password = process.env.QA_PASSWORD
  if (!email || !password) throw new Error("Local QA credentials were not loaded; no login was attempted.")

  await page.goto("/login", { waitUntil: "networkidle" })
  const emailField = page.locator("#email")
  const passwordField = page.locator("#password")
  const signInButton = page.getByRole("button", { name: "Sign in", exact: true })
  await expect(emailField).toBeVisible()
  await expect(emailField).toBeEnabled()
  await expect(passwordField).toBeVisible()
  await expect(passwordField).toBeEnabled()
  await expect(signInButton).toBeVisible()
  await expect(signInButton).toBeEnabled()
  await emailField.fill(email)
  await passwordField.fill(password)

  const signInStartedAt = Date.now()
  const isSignInRequest = (request: import("@playwright/test").Request) => {
    const url = new URL(request.url())
    return url.pathname === "/api/auth/sign-in/email" && request.method() === "POST"
  }
  const signInRequestPromise = page.waitForRequest(isSignInRequest, { timeout: 20_000 })
  await signInButton.click()

  let signInRequest: import("@playwright/test").Request
  try {
    signInRequest = await signInRequestPromise
  } catch {
    console.log(JSON.stringify({ method: null, pathname: null, status: null, elapsedMs: Date.now() - signInStartedAt }))
    throw new Error("No sign-in POST request was observed within 20000ms.")
  }
  const signInResponse = await signInRequest.response()
  console.log(
    JSON.stringify({
      method: signInRequest.method(),
      pathname: new URL(signInRequest.url()).pathname,
      status: signInResponse?.status() ?? null,
      elapsedMs: Date.now() - signInStartedAt,
    }),
  )
  if (!signInResponse) throw new Error("Sign-in POST was observed but no response was received.")

  // Scope to the login form: Next.js renders a <next-route-announcer role="alert"> that announces the
  // destination page title after a successful sign-in, which an unscoped getByRole("alert") would match.
  const loginAlert = page.locator("form").getByRole("alert")
  if (!signInResponse.ok() && (await loginAlert.isVisible().catch(() => false))) {
    const text = (await loginAlert.innerText()).trim()
    const safeMessages = new Set(["The email or password is not correct.", "Too many attempts. Please wait a minute and try again."])
    throw new Error(`Production QA login failed: ${safeMessages.has(text) ? text : `HTTP ${signInResponse.status()}`}`)
  }
  if (!signInResponse.ok()) {
    throw new Error(`Production QA login failed: HTTP ${signInResponse.status()}`)
  }

  await expect(page).not.toHaveURL(/\/login(?:\?|$)/)

  const sessionResponse = await context.request.get("/api/auth/get-session")
  if (!sessionResponse.ok()) throw new Error(`Session lookup failed: HTTP ${sessionResponse.status()}`)
  const sessionBody = (await sessionResponse.json().catch(() => null)) as {
    user?: { email?: string; role?: string }
    session?: unknown
  } | null
  if (!sessionBody?.user || sessionBody.user.email !== email || sessionBody.user.role !== "admin") {
    throw new Error("Session was not created for the configured QA account.")
  }

  const cookies = await context.cookies(baseURL)
  const sessionCookie = cookies.find((cookie) => cookie.name === "__Secure-mis.session_token")
  if (!sessionCookie) throw new Error("Expected secure session cookie was not issued.")
  if (!sessionCookie.secure || !sessionCookie.httpOnly || sessionCookie.sameSite !== "Lax") {
    throw new Error("Session cookie security attributes did not match Secure, HttpOnly, SameSite=Lax.")
  }
  const remainingSeconds = sessionCookie.expires - Date.now() / 1000
  if (remainingSeconds < 6 * 24 * 60 * 60 || remainingSeconds > 7 * 24 * 60 * 60 + 120) {
    throw new Error("Session cookie expiry was outside the configured seven-day window.")
  }

  const adminPage = await page.goto("/dashboard/admin/settings", { waitUntil: "domcontentloaded" })
  if (adminPage?.status() !== 200 || new URL(page.url()).pathname === "/login") {
    throw new Error(`Protected Admin page access failed: HTTP ${adminPage?.status() ?? "no response"}.`)
  }

  const protectedApi = await context.request.get(`/api/business-development/invoices/${invalidSessionId}/balance`)
  if (protectedApi.status() !== 404) {
    throw new Error(`Protected API access did not reach the authenticated not-found response: HTTP ${protectedApi.status()}.`)
  }

  await page.getByText("Administrator", { exact: true }).click()
  const signOutResponsePromise = page.waitForResponse(
    (response) => response.url().includes("/api/auth/sign-out") && response.request().method() === "POST",
    { timeout: 15_000 },
  )
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click()
  const signOutResponse = await signOutResponsePromise
  if (!signOutResponse.ok()) throw new Error(`Logout failed: HTTP ${signOutResponse.status()}.`)

  await expect(page).toHaveURL(/\/login(?:\?|$)/)
  const afterLogout = await context.request.get("/api/auth/get-session")
  const afterLogoutBody = await afterLogout.json().catch(() => undefined)
  if (!afterLogout.ok() || afterLogoutBody !== null) {
    throw new Error("Session remained active after logout.")
  }
  const apiAfterLogout = await context.request.get(`/api/business-development/invoices/${invalidSessionId}/balance`)
  if (apiAfterLogout.status() !== 401) {
    throw new Error(`Protected API did not reject the logged-out session: HTTP ${apiAfterLogout.status()}.`)
  }
})
