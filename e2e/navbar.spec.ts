import { expect, test, type Page } from "@playwright/test"

// Global top navbar (src/components/app-navbar.tsx): breadcrumb, search palette, + New, recent pages, theme, account.
// Creates the first admin when this file runs on its own (mis.spec.ts normally does that first).
test.describe.configure({ mode: "serial" })

const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
const ADMIN = { email: "e2e-admin@example.com", password: "E2E-admin-password-123" }
const SHOTS = process.env.NAVBAR_SHOTS // optional folder for review screenshots

async function ensureAdmin(page: Page) {
  await page.goto("/setup")
  if (!(await page.locator("#token").isVisible().catch(() => false))) {
    // Setup already done (by an earlier test in this file): each test gets a fresh
    // browser context, so sign in explicitly or /dashboard redirects to /login.
    const res = await page.request.post("/api/auth/sign-in/email", { data: { email: ADMIN.email, password: ADMIN.password }, headers: { origin: new URL(page.url()).origin } })
    if (!res.ok()) throw new Error(`sign-in as first admin failed: ${res.status()}`)
    return
  }
  await page.fill("#token", SETUP_TOKEN)
  await page.fill("#name", "E2E Admin")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.fill("#confirm", ADMIN.password)
  await page.click("button[type=submit]")
  await expect(page.getByText("Administrator created")).toBeVisible()
  if (await page.locator("#token").isVisible().catch(() => false)) {
    await page.fill("#token", SETUP_TOKEN)
    await page.fill("#name", "E2E Admin")
    await page.fill("#email", ADMIN.email)
    await page.fill("#password", ADMIN.password)
    await page.fill("#confirm", ADMIN.password)
    await page.click("button[type=submit]")
    await expect(page.getByText("Administrator created")).toBeVisible()
  }
  await login(page)
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)\b/, level: 1 })).toBeVisible({ timeout: 30_000 })
}

async function login(page: Page) {
  await page.goto("/login")
  await page.waitForLoadState("networkidle")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"))
}

/** The navbar once React has hydrated it (dev mode can take seconds on heavy pages). */
const navbar = (page: Page) => page.locator('[data-slot="app-navbar"][data-hydrated]')

test("breadcrumb shows the module and page", async ({ page }) => {
  await ensureAdmin(page)
  await page.goto("/dashboard/weekly")
  const crumb = navbar(page).getByRole("navigation", { name: "Breadcrumb" })
  await expect(crumb).toContainText("Recruitment")
  await expect(crumb).toContainText("Weekly MIS")
  await page.goto("/dashboard/enquiries")
  await expect(crumb).toContainText("Business Development")
  await expect(crumb).toContainText("Enquiries")
  // The navbar does not repeat the sidebar's page list.
  await expect(navbar(page).getByRole("link", { name: "Quotations" })).toHaveCount(0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-bar.png` })
})

test("search palette opens with Ctrl+K and sends the query to the chosen list", async ({ page }) => {
  await ensureAdmin(page)
  // A lead to find (the lead list shows its table only when there is data).
  await page.goto("/dashboard/candidates/new")
  await page.waitForLoadState("networkidle")
  await page.getByLabel(/Candidate name/).fill("Asha Navbar")
  // Keyboard selection can occasionally miss on a slow machine; verify a value landed and retry once.
  const pickCombobox = async (name: string) => {
    const box = page.getByRole("combobox", { name })
    for (let attempt = 0; attempt < 3; attempt++) {
      await box.click()
      await page.locator('[role="listbox"]:visible').first().waitFor({ state: "visible" })
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      await page.waitForTimeout(300)
      const text = (await box.innerText()).trim()
      if (text && !/select|choose|stage|source/i.test(text.replace(name, ""))) return
      if (text && text.length > name.length) return
    }
    await expect(box).toBeVisible()
  }
  await pickCombobox("Lead source")
  await pickCombobox("Current stage")
  await page.locator('input[name="phone"]').fill(`91${String(Date.now()).slice(-8)}`)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\?scope=all&lead=/)

  await page.goto("/dashboard/weekly")
  await expect(navbar(page)).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  const palette = page.getByRole("dialog", { name: "Search and quick actions" })
  await expect(palette).toBeVisible()
  await palette.getByRole("combobox", { name: "Search" }).fill("Asha")
  for (const name of ["Candidate leads", "Employer leads", "HR service leads", "Companies", "Enquiries"])
    await expect(palette.getByRole("option", { name: new RegExp(`^${name}`) })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/palette-search.png` })
  await palette.getByRole("option", { name: /^Candidate leads/ }).click()
  await page.waitForURL(/\/candidates\?scope=all&q=Asha/)
  await expect(palette).toBeHidden()
  await expect(page.getByPlaceholder("Search name, ID, stage, source…")).toHaveValue("Asha")
  await expect(page.getByRole("button", { name: "Asha Navbar" }).first()).toBeVisible()

  // Trigger button + keyboard: Enter runs the highlighted search.
  await navbar(page).getByRole("button", { name: "Search and quick actions" }).click()
  await palette.getByRole("combobox", { name: "Search" }).fill("Acme")
  await palette.getByRole("option", { name: /^Companies/ }).hover()
  await page.keyboard.press("Enter")
  await page.waitForURL(/\/companies\?q=Acme/)
  await expect(page.getByLabel("Search companies")).toHaveValue("Acme")
})

test("+ New menu starts records from anywhere", async ({ page }) => {
  await login(page)
  await page.goto("/dashboard/weekly")
  await navbar(page).getByRole("button", { name: "Create new" }).click()
  const menu = page.getByRole("menu")
  for (const name of [/Candidate lead/, /Employer lead/, /Upload Excel/, /Company/, /Payment received/]) await expect(menu.getByRole("menuitem", { name })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/new-menu.png` })
  await menu.getByRole("menuitem", { name: /Employer lead/ }).click()
  await page.waitForURL(/\/leads\/new\?type=employer/)
  await expect(page.getByRole("heading", { name: "Add an employer" })).toBeVisible()
})

test("recently viewed pages come back in one click", async ({ page }) => {
  await login(page)
  await page.goto("/dashboard/monthly")
  await expect(page.locator("#page-hero-title")).toBeVisible()
  await page.waitForTimeout(1200) // pages are remembered shortly after their heading renders
  await page.goto("/dashboard/quotations")
  await expect(page.locator("#page-hero-title")).toBeVisible()
  await page.waitForTimeout(1200)
  await navbar(page).getByRole("button", { name: "Recently viewed" }).click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem", { name: /Monthly/ })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/recent.png` })
  await menu.getByRole("menuitem", { name: /Monthly/ }).click()
  await page.waitForURL(/\/monthly/)
})

test("theme toggle and profile menu", async ({ page }) => {
  await login(page)
  const bar = navbar(page)
  const html = page.locator("html")
  await expect(html).not.toHaveClass(/\bdark\b/)
  await bar.getByRole("button", { name: "Toggle dark mode" }).click()
  await expect(html).toHaveClass(/\bdark\b/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-dark.png` })
  await bar.getByRole("button", { name: "Toggle dark mode" }).click()
  await expect(html).not.toHaveClass(/\bdark\b/)

  await bar.getByRole("button", { name: "Account menu" }).click()
  const menu = page.getByRole("menu")
  await expect(menu.getByText(ADMIN.email)).toBeVisible()
  // "Administrator" appears twice by design: the role badge in the profile header and the demo role switcher radio.
  await expect(menu.locator("span.rounded-full").filter({ hasText: /^Administrator$/ })).toBeVisible()
  await expect(menu.getByRole("menuitemradio", { name: "Administrator" })).toBeVisible()
  await menu.getByRole("menuitemradio", { name: "Dark" }).click()
  await expect(html).toHaveClass(/\bdark\b/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/profile-dark.png` })
  await menu.getByRole("menuitemradio", { name: "Light" }).click()
  await expect(html).not.toHaveClass(/\bdark\b/)
  await page.keyboard.press("Escape")
  await bar.getByRole("button", { name: "Account menu" }).click()
  await page.getByRole("menuitem", { name: "Account settings" }).click()
  await page.waitForURL(/\/account\/security/)
})

test("phone and tablet keep every control reachable", async ({ page }) => {
  await login(page)
  for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1100 }]) {
    await page.setViewportSize(size)
    await page.goto("/dashboard/weekly")
    const bar = navbar(page)
    for (const name of ["Search and quick actions", "Create new", "Toggle dark mode", "Account menu"]) await expect(bar.getByRole("button", { name })).toBeVisible()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/bar-${size.width}.png` })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await navbar(page).getByRole("button", { name: "Search and quick actions" }).click()
  const palette = page.getByRole("dialog", { name: "Search and quick actions" })
  await expect(palette.getByRole("option", { name: /New candidate lead/ })).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/palette-mobile.png` })
  await page.keyboard.press("Escape")
})

test("sign out asks first, then ends the session", async ({ page }) => {
  await login(page)
  const bar = navbar(page)
  await bar.getByRole("button", { name: "Account menu" }).click()
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  const popup = page.getByRole("alertdialog")
  await expect(popup).toBeVisible()
  await popup.getByRole("button", { name: "Cancel" }).click()
  await expect(popup).toBeHidden()
  await expect(page).not.toHaveURL(/\/login/)

  await bar.getByRole("button", { name: "Account menu" }).click()
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Sign out", exact: true }).click()
  // Sign-out lands on the marketing home (app-navbar signOut: router.replace("/")), session ended.
  await page.waitForURL((u) => u.pathname === "/")
  await page.goto("/dashboard/weekly")
  await expect(page).toHaveURL(/\/login/)
})
