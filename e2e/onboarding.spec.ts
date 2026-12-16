import path from "node:path"
import { expect, test, type Page } from "@playwright/test"

/** The app not-found page (src/app/(app)/dashboard/not-found.tsx): its h1 is the only reliable sign; "404" is in a paragraph. */
const notFoundHeading = (page: Page) => page.getByRole("heading", { name: /page doesn.t exist/i, level: 1 })

/**
 * Browser verification of Phase 3 (company onboarding) on the isolated e2e profile (throw-away PGlite database). Viewports are
 * resized, not device-emulated. Screenshots go to ONBOARDING_SHOTS (default test-results/onboarding).
 */
const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
const ADMIN = { name: "Onboarding Admin", email: "e2e-onboarding-admin@example.com", password: "E2E-onboarding-password-123" }
const SHOTS = process.env.ONBOARDING_SHOTS || path.join("test-results", "onboarding")
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")

async function fillStable(page: Page, selector: string, value: string) {
  await expect(async () => {
    await page.fill(selector, value)
    await expect(page.locator(selector)).toHaveValue(value, { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

async function signIn(page: Page) {
  await page.goto("/setup")
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined)
  if (await page.locator("#token").count()) {
    await fillStable(page, "#token", SETUP_TOKEN)
    await fillStable(page, "#name", ADMIN.name)
    await fillStable(page, "#email", ADMIN.email)
    await fillStable(page, "#password", ADMIN.password)
    await fillStable(page, "#confirm", ADMIN.password)
    await page.click("button[type=submit]")
    await expect(page.getByText("Administrator created")).toBeVisible()
  }
  await page.goto("/login")
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined)
  await fillStable(page, "#email", ADMIN.email)
  await fillStable(page, "#password", ADMIN.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 90_000 })
}

/** Signs in as a brand-new administrator with no organisation and creates one through the onboarding form (the real first step). */
async function createAndSwitch(page: Page, name: string, slug: string) {
  const origin = new URL(page.url() === "about:blank" ? "http://localhost:3004" : page.url()).origin
  const user = { name: `${name} Admin`, email: `admin-${slug}@example.com`, password: "E2E-onboarding-user-123" }
  const made = await page.request.post("/api/auth/admin/create-user", { data: { ...user, role: "admin" }, headers: { origin } })
  expect(made.ok(), await made.text()).toBeTruthy()
  await page.request.post("/api/auth/sign-out", { headers: { origin } })
  await page.context().clearCookies()
  await page.goto("/login")
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined)
  await fillStable(page, "#email", user.email)
  await fillStable(page, "#password", user.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 90_000 })
  // Signing in lands on /dashboard, which sends an organisation-less user here by itself.
  await page.waitForURL((u) => u.pathname === "/dashboard/onboarding", { timeout: 60_000 })
  await fillStable(page, "#org-name", name)
  await fillStable(page, "#org-slug", slug)
  await page.getByRole("button", { name: /create organisation/i }).click()
  await expect(page.getByText(/Step 1 of 7/).first()).toBeVisible({ timeout: 60_000 }) // the wizard replaces the creation form
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const stepText = (page: Page, n: number) => expect(page.getByText(new RegExp(`Step ${n} of 7`)).first()).toBeVisible()
const next = (page: Page) => page.getByRole("button", { name: /Save and continue/ }).click()

test.describe.configure({ mode: "serial" })

test("existing organisation goes straight to the dashboard and never sees onboarding", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)
  await page.goto("/dashboard")
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)\b/, level: 1 })).toBeVisible()
  await page.goto("/dashboard/onboarding")
  await page.waitForURL((u) => u.pathname === "/dashboard", { timeout: 30_000 })
})

test("a new organisation is guided through setup, can leave and resume, and lands on its configured dashboard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page)

  // Create a brand-new organisation (the same endpoint the onboarding form posts to); it becomes the session's active one.
  await createAndSwitch(page, "Northwind Talent", "northwind-talent")

  // The dashboard sends its administrator to the guided setup.
  await page.goto("/dashboard")
  await page.waitForURL((u) => u.pathname === "/dashboard/onboarding", { timeout: 60_000 })
  await stepText(page, 1)
  await expect(page.getByRole("heading", { name: "Set up Northwind Talent" })).toBeVisible()
  await page.screenshot({ path: path.join(SHOTS, "step1-desktop.png") })
  await page.getByRole("button", { name: "Get started" }).click()

  // Company: required fields are checked before anything is saved.
  await stepText(page, 2)
  await expect(page.getByLabel("Company name")).toHaveValue("Northwind Talent")
  await next(page)
  await expect(page.getByText("Enter the company contact email.")).toBeVisible()
  await page.getByLabel("Contact email").fill("not-an-email")
  await page.getByLabel("Website (optional)").fill("northwind")
  await next(page)
  await expect(page.getByText(/Enter a valid contact email/)).toBeVisible()
  await expect(page.getByText(/full web address/)).toBeVisible()
  await page.getByLabel("Contact email").fill("hello@northwind.example")
  await page.getByLabel("Website (optional)").fill("https://northwind.example")
  await page.getByLabel("Phone (optional)").fill("+91 98765 43210")
  await page.getByLabel("Industry (optional)").fill("Healthcare")
  await page.screenshot({ path: path.join(SHOTS, "step2-desktop.png"), fullPage: true })
  await next(page)

  // Branding & appearance: Meptor Green is preselected; pick another theme, upload and replace a logo, check the preview.
  await stepText(page, 3)
  await expect(page.getByRole("heading", { name: "Branding & appearance" })).toBeVisible()
  await expect(page.getByRole("radio", { name: /Meptor Green/ })).toHaveAttribute("aria-checked", "true")
  await page.getByRole("radio", { name: /Ocean Blue/ }).click()
  await expect(page.getByRole("radio", { name: /Ocean Blue/ })).toHaveAttribute("aria-checked", "true")
  await expect(page.getByRole("radio", { name: /Meptor Green/ })).toHaveAttribute("aria-checked", "false")
  const preview = page.getByRole("img", { name: /Preview of the light interface/ })
  await expect(preview).toHaveAttribute("style", /--primary:\s*#1d4ed8/)
  // An invalid file is refused in the browser with a clear message; a real image is accepted, then replaced.
  await page.getByLabel("Logo file").setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") })
  await expect(page.getByText(/The logo must be PNG, JPEG or WebP/)).toBeVisible()
  await page.getByLabel("Logo file").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG })
  await expect(page.getByRole("img", { name: "Logo preview" })).toBeVisible()
  await page.getByLabel("Logo file").setInputFiles({ name: "logo2.png", mimeType: "image/png", buffer: PNG })
  await expect(page.getByText(/not saved yet/).first()).toBeVisible()
  await page.getByLabel("Tagline").fill("People first")
  await expect(preview).toContainText("Northwind Talent")
  await expect(page.getByLabel("Where your logo appears")).toContainText("Loading")
  await page.getByRole("button", { name: "dark", exact: true }).click()
  await expect(page.getByRole("img", { name: /Preview of the dark interface/ })).toBeVisible()
  expect(await overflow(page), "branding step overflows on desktop").toBeLessThanOrEqual(1)
  await page.screenshot({ path: path.join(SHOTS, "step3-desktop.png"), fullPage: true })
  await next(page)

  // Leave and come back: the saved step and details are restored.
  await stepText(page, 4)
  await page.reload()
  await stepText(page, 4)
  await page.getByRole("button", { name: "Back" }).click()
  await stepText(page, 3)
  await expect(page.getByLabel("Tagline")).toHaveValue("People first")
  await page.getByRole("button", { name: "Back" }).click()
  await expect(page.getByLabel("Company name")).toHaveValue("Northwind Talent")
  await expect(page.getByLabel("Contact email")).toHaveValue("hello@northwind.example")
  await next(page)
  await stepText(page, 3)
  await page.getByRole("button", { name: "Skip" }).click()

  // Modules: at least one is required; turn Business Development off.
  await stepText(page, 4)
  const bd = page.getByRole("checkbox", { name: /Business Development/ })
  const hr = page.getByRole("checkbox", { name: /HR Services/ })
  const rec = page.getByRole("checkbox", { name: /Recruitment/ })
  await bd.click()
  await hr.click()
  await rec.click()
  await expect(page.getByText("Choose at least one module to start with.").first()).toBeVisible()
  await next(page)
  await stepText(page, 4)
  await rec.click()
  await page.screenshot({ path: path.join(SHOTS, "step4-desktop.png"), fullPage: true })
  await next(page)

  // Preferences.
  await stepText(page, 5)
  await page.getByText("Dark", { exact: true }).click()
  await page.getByText("Compact", { exact: true }).click()
  await next(page)

  // Team: skipped here (adding people is covered by its own test).
  await stepText(page, 6)
  await next(page)

  // Review, then edit a section and return.
  await stepText(page, 7)
  await expect(page.getByText("Northwind Talent").first()).toBeVisible()
  await expect(page.getByText("Recruitment", { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/Logo added · Ocean Blue theme/)).toBeVisible()
  await page.getByRole("button", { name: "Edit Modules" }).click()
  await stepText(page, 4)
  await next(page)
  await stepText(page, 5)
  await next(page)
  await stepText(page, 6)
  await next(page)
  await stepText(page, 7)
  await page.screenshot({ path: path.join(SHOTS, "step6-desktop.png"), fullPage: true })
  await page.getByRole("button", { name: "Complete setup" }).click()
  await expect(page.getByRole("heading", { name: "Northwind Talent is ready" })).toBeVisible()
  await page.screenshot({ path: path.join(SHOTS, "done-desktop.png") })

  // Completing setup revalidates the page, and the onboarding route sends a finished organisation to the dashboard on its own,
  // so the "ready" screen may already be gone: click its button only if it is still there.
  await page.getByRole("button", { name: "Go to your dashboard" }).click({ timeout: 10_000 }).catch(() => undefined)
  await page.waitForURL((u) => u.pathname === "/dashboard", { timeout: 60_000 })
  const sidebar = page.locator("[data-slot=sidebar], [data-sidebar=sidebar]").first()
  await expect(sidebar).toContainText("Northwind Talent")
  await expect(sidebar.getByRole("link", { name: "Candidate leads", exact: true })).toBeVisible()
  await expect(sidebar.getByRole("link", { name: "Companies", exact: true })).toHaveCount(0)
  await expect(sidebar.getByRole("link", { name: "Other HR services", exact: true })).toHaveCount(0)
  // The saved theme and logo are live in the app shell.
  await expect(sidebar.locator("img[src*='/api/branding/asset?kind=logo']")).toBeVisible()
  expect(await page.evaluate(() => [...document.querySelectorAll("style")].some((s) => (s.textContent ?? "").includes("--primary:#1d4ed8")))).toBe(true)
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)\b/, level: 1 })).toBeVisible()
  // A direct reload of the dashboard works too.
  await page.reload()
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)\b/, level: 1 })).toBeVisible()

  // Completed: onboarding is not shown again, and the dashboard no longer redirects.
  await page.goto("/dashboard/onboarding")
  await page.waitForURL((u) => u.pathname === "/dashboard", { timeout: 30_000 })
  await page.goto("/dashboard")
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto("/dashboard/companies")
  await expect(notFoundHeading(page)).toBeVisible()
})

test("onboarding layout on tablet and mobile", async ({ page }) => {
  await signIn(page)
  await createAndSwitch(page, "Mobile Org", "mobile-org")
  for (const [name, size] of [["tablet", { width: 768, height: 1024 }], ["mobile", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size)
    await page.goto("/dashboard/onboarding")
    await stepText(page, 1)
    expect(await overflow(page), `step 1 overflows at ${name}`).toBeLessThanOrEqual(1)
    await page.screenshot({ path: path.join(SHOTS, `step1-${name}.png`), fullPage: true })
  }
  await page.getByRole("button", { name: "Get started" }).click()
  await stepText(page, 2)
  expect(await overflow(page), "company step overflows on mobile").toBeLessThanOrEqual(1)
  await page.screenshot({ path: path.join(SHOTS, "step2-mobile.png"), fullPage: true })
  await page.getByLabel("Contact email").fill("hello@mobile.example")
  await next(page)
  await stepText(page, 3)
  await page.getByRole("radio", { name: /Warm Sunset/ }).click()
  await expect(page.getByRole("radio", { name: /Warm Sunset/ })).toHaveAttribute("aria-checked", "true")
  expect(await overflow(page), "branding step overflows on mobile").toBeLessThanOrEqual(1)
  await page.screenshot({ path: path.join(SHOTS, "step3-mobile.png"), fullPage: true })
  for (const el of await page.getByRole("button").all()) {
    const box = await el.boundingBox()
    if (box) expect(box.height >= 24 && box.width >= 24, `button target size (${await el.innerText().catch(() => "")} ${JSON.stringify(box)})`).toBe(true)
  }
})
