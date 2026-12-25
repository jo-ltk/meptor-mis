import { expect, test, type Page } from "@playwright/test"

/**
 * Get Started -> site-styled workspace set-up (/get-started/setup) -> dashboard, then the Administration screens with dummy
 * data: branding (theme, logo upload/replace/remove, colours applied before the first paint, no built-in teal glow left) and
 * Settings (stages, aliases, sources, lists: add / rename / deactivate / delete). Isolated e2e profile (throw-away PGlite);
 * needs DEMO_SIGNUP=on for the server.
 */
const RUN = Date.now().toString(36)
const USER = { name: "Admin Check", email: `admin-check-${RUN}@example.com`, password: "E2E-admin-check-password-123" }
const COMPANY = `Check Co ${RUN}`
// Two real (different) PNGs, so "replace" really changes the stored file.
const PNG_A = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
const PNG_B = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
const SUNSET = "#c2410c"
const OCEAN = "#1d4ed8"
const TEAL_RGB = ["38, 86, 93", "124, 195, 193", "95, 163, 163", "47, 122, 128"]

test.describe.configure({ mode: "serial" })
// The first visit to each page compiles it on the dev server; the sign-up journey touches many pages in one test.
test.setTimeout(420_000)

const primaryOf = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim().toLowerCase())

async function hydrated(page: Page, selector: string) {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel)
      return !!el && Object.keys(el).some((k) => k.startsWith("__reactProps$"))
    },
    selector,
    { timeout: 120_000 },
  )
}

async function toast(page: Page, text: string | RegExp) {
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: text }).first()).toBeVisible({ timeout: 30_000 })
}

async function signIn(page: Page) {
  const origin = new URL(page.url().startsWith("http") ? page.url() : (process.env.E2E_BASE_URL ?? "http://localhost:3004")).origin
  const r = await page.request.post("/api/auth/sign-in/email", {
    data: { email: USER.email, password: USER.password },
    headers: { origin },
  })
  expect(r.ok(), await r.text()).toBeTruthy()
}

test("Get Started: sign-up shows Next, then the site-styled setup steps, and only then the dashboard", async ({ page }) => {
  await page.goto("/get-started")
  await hydrated(page, "form[aria-labelledby='demo-start-title'] input")
  await expect(page.getByRole("button", { name: /create my demo/i })).toHaveCount(0)
  await page.getByLabel("Full name").fill(USER.name)
  await page.getByLabel("Work email").fill(USER.email)
  await page.locator("#demo-password").fill(USER.password)
  await page.getByRole("button", { name: /^Next/ }).click()

  await page.waitForURL("**/get-started/setup", { timeout: 90_000 })
  await page.waitForLoadState("networkidle")
  await expect(page.getByRole("heading", { name: "Your workspace", level: 1 })).toBeVisible()
  await expect(page.getByText(/Step 1 of 7/).first()).toBeVisible()
  await hydrated(page, "#setup-title ~ * input, form[aria-labelledby='setup-title'] input")
  await page.getByLabel("Company or workspace name").fill(COMPANY)
  await page.getByRole("button", { name: /^Next/ }).click()

  // Company: required fields are validated before anything is saved.
  await expect(page.getByText(/Step 2 of 7/)).toBeVisible({ timeout: 90_000 })
  await page.getByLabel("Contact email").fill("")
  await page.getByRole("button", { name: /^Next/ }).click()
  await expect(page.getByText("Fix the highlighted fields first.")).toBeVisible()
  await page.getByLabel("Contact email").fill(`hello-${RUN}@example.com`)
  await page.getByLabel("Phone (optional)").fill("+91 98470 43210")
  await page.getByRole("button", { name: /^Next/ }).click()

  // Branding: a theme and a logo.
  await expect(page.getByText(/Step 3 of 7/)).toBeVisible({ timeout: 60_000 })
  await page.getByRole("button", { name: /Warm Sunset/ }).click()
  await expect(page.getByRole("button", { name: /Warm Sunset/ })).toHaveAttribute("aria-pressed", "true")
  await page.locator("input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_A })
  await expect(page.getByRole("img", { name: /logo/ })).toBeVisible()
  await page.getByRole("button", { name: /^Next/ }).click()

  await expect(page.getByText(/Step 4 of 7/)).toBeVisible({ timeout: 60_000 })
  await page.getByRole("button", { name: /^Next/ }).click()
  await expect(page.getByText(/Step 5 of 7/)).toBeVisible({ timeout: 60_000 })
  await page.getByRole("button", { name: "Light", exact: true }).click()
  await page.getByRole("button", { name: /^Next/ }).click()

  await expect(page.getByText(/Step 6 of 7/)).toBeVisible({ timeout: 60_000 })
  await page.getByRole("button", { name: /^Next/ }).click()
  await expect(page.getByText(/Step 7 of 7/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText("Logo added · Warm Sunset theme")).toBeVisible()
  await page.getByRole("button", { name: /Finish setup/ }).click()
  await expect(page.getByRole("heading", { name: new RegExp(`${COMPANY}.* is ready`) })).toBeVisible({ timeout: 60_000 })
  expect(new URL(page.url()).pathname).toBe("/get-started/setup") // no dashboard before the person chooses to go
  await page.getByRole("button", { name: /Go to your dashboard/ }).click()
  await page.waitForURL((u) => u.pathname === "/dashboard", { timeout: 90_000 })

  // Finished: the setup page shows the ready screen again, never the steps.
  await page.goto("/get-started/setup")
  await expect(page.getByRole("heading", { name: new RegExp(`${COMPANY}.* is ready`) })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/Step \d of 7/)).toHaveCount(0)
})

test("branding colours apply everywhere, before the first paint, with no built-in teal glow", async ({ page }) => {
  await page.goto("/")
  await signIn(page)
  // Records --primary on the first animation frame, i.e. what the person sees first, before the streamed branding arrives.
  await page.addInitScript(() => {
    requestAnimationFrame(() => {
      ;(window as unknown as { __firstPrimary: string }).__firstPrimary = getComputedStyle(document.documentElement)
        .getPropertyValue("--primary")
        .trim()
    })
  })
  await page.goto("/dashboard")
  await expect(page.locator("style[data-branding]")).toHaveCount(1, { timeout: 90_000 })
  expect(await primaryOf(page)).toBe(SUNSET)
  // Second load: the cached colours are there from the very first frame (the refresh used to flash teal first).
  // The browser stores them once the page has hydrated (BrandingCache effect), so wait for that before reloading.
  await page.waitForFunction(() => !!localStorage.getItem("meptor-branding-css"), null, { timeout: 60_000 })
  await page.reload()
  await expect(page.locator("style[data-branding]")).toHaveCount(1, { timeout: 90_000 })
  const first = await page.evaluate(() => (window as unknown as { __firstPrimary?: string }).__firstPrimary ?? "")
  expect(first.toLowerCase()).toBe(SUNSET)
  await expect(page.locator(`#branding-boot`)).toHaveCount(0) // the early copy is removed once the real stylesheet is in

  // Moving glow behind the dashboard, sidebar clock: built from the theme, not the built-in teal.
  const glows = await page.evaluate(() => {
    const read = (sel: string, pseudo?: string) => {
      const el = document.querySelector(sel)
      return el ? getComputedStyle(el, pseudo).backgroundImage : ""
    }
    return [read(".glass-backdrop", "::before"), read(".sidebar-scene")]
  })
  for (const g of glows.filter(Boolean)) for (const teal of TEAL_RGB) expect(g).not.toContain(teal)

  // Logo in the sidebar is the uploaded one.
  const logo = page.locator("img[src*='/api/branding/asset?kind=logo']").first()
  await expect(logo).toBeVisible()
  const res = await page.request.get((await logo.getAttribute("src"))!)
  expect(res.ok()).toBeTruthy()
  expect(Buffer.from(await res.body()).equals(PNG_A)).toBeTruthy()

  // Hero secondary text (date line, "Compared with ...") is a tint of the brand, not the built-in teal-grey.
  const heroMuted = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--hero-muted").trim().toLowerCase(),
  )
  expect(["#a8c2c1", "#b3cbca", ""]).not.toContain(heroMuted)

  // Dark mode follows the brand too.
  await page.evaluate(() => document.documentElement.classList.add("dark"))
  const darkBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--background").trim().toLowerCase())
  expect(darkBg).not.toBe("#0a1b1f")
})

test("Branding settings: change theme, replace and remove the logo, and it sticks after reload", async ({ page }) => {
  await page.goto("/")
  await signIn(page)
  await page.goto("/dashboard/admin/settings/branding")
  await hydrated(page, "[role=radiogroup][aria-label='Colour theme'] [role=radio]")
  await page.getByRole("radio", { name: /Ocean Blue/ }).click()
  await page.locator("input[type=file][aria-label='Logo file']").setInputFiles({ name: "logo-b.png", mimeType: "image/png", buffer: PNG_B })
  await page.getByRole("button", { name: "Save changes" }).click()
  await toast(page, /saved/i)
  await page.reload()
  await expect(page.locator("style[data-branding]")).toHaveCount(1, { timeout: 90_000 })
  expect(await primaryOf(page)).toBe(OCEAN)
  const src = await page.locator("img[src*='/api/branding/asset?kind=logo']").first().getAttribute("src")
  expect(Buffer.from(await (await page.request.get(src!)).body()).equals(PNG_B)).toBeTruthy()

  // Remove the logo.
  await hydrated(page, "[role=radiogroup][aria-label='Colour theme'] [role=radio]")
  await page
    .getByRole("button", { name: /^Remove/ })
    .first()
    .click()
  await page.getByRole("button", { name: "Save changes" }).click()
  await toast(page, /saved/i)
  await page.reload()
  await expect(page.locator("style[data-branding]")).toHaveCount(1, { timeout: 90_000 })
  await expect(page.locator("img[src*='/api/branding/asset?kind=logo']")).toHaveCount(0)
})

test("Settings: stages, aliases, sources and lists – add, rename, deactivate, delete; only this organisation's rows", async ({ page }) => {
  await page.goto("/")
  await signIn(page)
  await page.goto("/dashboard/admin/settings")
  await hydrated(page, "#ns")

  // Only this organisation's stages (other organisations exist in this database): no repeated stage names.
  const names = await page.getByLabel("Stage name").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))
  expect(names.length).toBeGreaterThan(0)
  expect(new Set(names).size).toBe(names.length)

  // Add.
  const stage = `E2E Stage ${RUN}`
  await page.locator("#ns").fill(stage)
  await page.getByRole("button", { name: "Add stage" }).click()
  await toast(page, "Stage added.")
  await expect(page.locator(`input[aria-label='Stage name'][value='${stage}']`)).toHaveCount(1)
  // Typing changes the input's value attribute, so the row is held by its position, not by its name.
  const at = await page
    .locator("tbody tr")
    .evaluateAll(
      (rows, v) => rows.findIndex((r) => (r.querySelector("input[aria-label='Stage name']") as HTMLInputElement | null)?.value === v),
      stage,
    )
  expect(at).toBeGreaterThanOrEqual(0)
  const row = page.locator("tbody tr").nth(at)

  // Rename.
  const renamed = `${stage} renamed`
  await row.getByLabel("Stage name").fill(renamed)
  await row.getByRole("button", { name: "Save" }).click()
  await toast(page, "Saved.")
  await expect(page.locator(`input[aria-label='Stage name'][value='${renamed}']`)).toHaveCount(1)
  const row2 = row

  // Alias add + delete.
  const alias = `crm-${RUN}`
  await row2.getByPlaceholder("name in CRM export").fill(alias)
  await row2.getByRole("button", { name: "Add", exact: true }).click()
  await toast(page, "Alternative name added.")
  await expect(row2.getByText(alias)).toBeVisible()
  await row2.getByRole("button", { name: `Remove ${alias}` }).click()
  await toast(page, "Alternative name removed.")
  await expect(row2.getByText(alias)).toHaveCount(0)

  // Deactivate.
  await row2.getByRole("checkbox").click()
  await toast(page, "Saved.")
  await expect(row2.getByRole("checkbox")).toHaveAttribute("aria-checked", "false")

  // Sources: add.
  await page.getByRole("tab", { name: "Sources" }).click()
  const source = `E2E Source ${RUN}`
  await page.locator("#src-name").fill(source)
  await page.getByRole("button", { name: "Add source" }).click()
  await toast(page, "Source added.")
  await expect(page.locator(`input[value='${source}']`).or(page.getByText(source)).first()).toBeVisible()

  // Lists: add a value and switch it off.
  await page.getByRole("tab", { name: "Lists" }).click()
  const value = `e2e-${RUN}`
  await page.getByPlaceholder("new value").first().fill(value)
  await page.getByRole("button", { name: "Add", exact: true }).first().click()
  await toast(page, "Added.")
  const item = page.getByRole("checkbox", { name: value })
  await expect(item).toBeVisible()
  await item.click()
  await toast(page, "Saved.")
  await expect(item).toHaveAttribute("aria-checked", "false")

  // Everything above survives a reload.
  await page.reload()
  await hydrated(page, "#ns")
  await expect(page.locator(`input[aria-label='Stage name'][value='${renamed}']`)).toHaveCount(1)
})
