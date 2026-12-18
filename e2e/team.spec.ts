import path from "node:path"
import { expect, test, type Page } from "@playwright/test"

/**
 * Browser verification of team permissions, invitations, roles, and organisation switching on an isolated test database.
 * Viewports are resized, not device-emulated. Screenshots go to TEAM_SHOTS (default test-results/team).
 */
const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"
const ADMIN = {
  name: process.env.E2E_TEAM_ADMIN_NAME || "Team Admin",
  email: process.env.E2E_TEAM_ADMIN_EMAIL || "e2e-team-admin@example.com",
  password: process.env.E2E_TEAM_ADMIN_PASSWORD || "E2E-team-password-123",
}
const runId = Date.now()
const MEMBER_EMAIL = `pat-employee-${runId}@example.com`
const INVITATION_EMAIL = `pat-invited-${runId}@example.com`
const SHOTS = process.env.TEAM_SHOTS || path.join("test-results", "team")
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } }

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

const horizontalOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const api = (page: Page, url: string, method = "GET", body?: unknown) =>
  page.evaluate(
    async ([u, m, b]) => {
      const res = await fetch(u as string, { method: m as string, headers: b ? { "Content-Type": "application/json" } : undefined, body: b ? JSON.stringify(b) : undefined })
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> }
    },
    [url, method, body] as const,
  )

test.describe.configure({ mode: "serial" })

test("Team page: add a person, filter, resend, revoke, role reference", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop)
  await signIn(page)
  await page.goto("/dashboard/admin/users")
  await expect(page.getByRole("heading", { name: "Team & permissions", level: 1 })).toBeVisible()
  await expect(page.getByText(ADMIN.email)).toBeVisible()
  await expect(page.getByRole("navigation", { name: "Settings sections" })).toBeVisible()

  await page.getByRole("button", { name: "Add user" }).click()
  await fillStable(page, 'input[name="name"]', `Pat Employee ${runId}`)
  await fillStable(page, 'input[name="email"]', MEMBER_EMAIL)
  await fillStable(page, 'input[name="password"]', "Temp-password-4567!")
  await page.getByRole("button", { name: "Create user" }).click()
  // "Add user" makes the person a member straight away (no invitation link).
  await expect(page.getByRole("heading", { name: "User added" })).toBeVisible({ timeout: 120_000 })
  await page.getByRole("button", { name: "Done" }).click()
  const member = page.getByRole("row", { name: new RegExp(MEMBER_EMAIL) })
  await expect(member.getByText("Active")).toBeVisible()

  // Invitations (sent from the API / e-mail flow) can still be resent and revoked from the page.
  const invited = await api(page, "/api/organisations/current/invitations", "POST", { email: INVITATION_EMAIL, role: "employee" })
  expect(invited.status).toBeLessThan(300)
  const link = String(invited.body.acceptUrl)
  await page.reload()
  const row = page.getByRole("row", { name: new RegExp(INVITATION_EMAIL) })
  await expect(row).toBeVisible()
  await expect(row.getByText("Invited", { exact: true })).toBeVisible()

  await page.getByPlaceholder("Search by name or email…").fill("no-such-person")
  await expect(page.getByText("No records match these filters")).toBeVisible()
  await page.getByPlaceholder("Search by name or email…").fill(INVITATION_EMAIL)
  await expect(row).toBeVisible()

  await row.getByRole("button", { name: /Actions for/ }).click()
  await page.getByRole("menuitem", { name: "Resend invitation" }).click()
  await page.getByRole("button", { name: "Resend", exact: true }).click()
  await expect(page.getByLabel("Invitation link")).toBeVisible()
  const newLink = await page.getByLabel("Invitation link").inputValue()
  expect(newLink).not.toBe(link)
  await page.getByRole("button", { name: "Done" }).click()

  await page.screenshot({ path: path.join(SHOTS, "team-desktop.png"), fullPage: true })

  await expect(async () => {
    await row.getByRole("button", { name: /Actions for/ }).click()
    await page.getByRole("menuitem", { name: /Revoke invitation/ }).click({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  await page.getByRole("button", { name: "Revoke", exact: true }).click()
  await expect(row.getByText("Invitation revoked")).toBeVisible()

  // The only administrator cannot change, remove or deactivate themself from the page.
  await page.getByPlaceholder("Search by name or email…").fill(ADMIN.email)
  await expect(page.getByRole("row", { name: new RegExp(ADMIN.email) }).getByRole("button", { name: /Actions for/ })).toHaveCount(0)

  await page.getByText("What each role can do").click()
  await expect(page.getByRole("heading", { name: "MIS Manager" })).toBeVisible()
})

test("Team page has no horizontal overflow on desktop, tablet and mobile", async ({ page }) => {
  await signIn(page)
  for (const [name, size] of Object.entries(VIEWPORTS)) {
    await page.setViewportSize(size)
    await page.goto("/dashboard/admin/users")
    await expect(page.getByRole("heading", { name: "Team & permissions", level: 1 })).toBeVisible()
    expect(await horizontalOverflow(page), `${name} overflow`).toBeLessThanOrEqual(1)
    await page.screenshot({ path: path.join(SHOTS, `team-${name}.png`), fullPage: true })
  }
})

test("Organisation switching A to B and back follows the session", async ({ page }) => {
  await page.setViewportSize(VIEWPORTS.desktop)
  await signIn(page)
  await page.goto("/dashboard/admin/users")
  const first = (await api(page, "/api/organisations")).body as { organisations: { organisationId: string; name: string }[] }
  const orgA = first.organisations[0]

  const created = await api(page, "/api/organisations", "POST", { name: "Second Co", slug: "second-co" })
  expect(created.status).toBe(201)
  await page.goto("/dashboard/admin/users")
  await expect(page.getByText("Second Co").first()).toBeVisible()
  await expect(page.getByText(MEMBER_EMAIL)).toHaveCount(0) // organisation A's invitation is not visible while B is active
  const membersB = (await api(page, "/api/organisations/current/members")).body as { members: { email: string }[] }
  expect(membersB.members.map((m) => m.email)).toEqual([ADMIN.email])

  const back = await api(page, "/api/organisations/switch", "POST", { organisationId: orgA.organisationId })
  expect(back.status).toBe(200)
  await page.goto("/dashboard/admin/users")
  await expect(page.getByText(MEMBER_EMAIL)).toBeVisible()
  const invA = (await api(page, "/api/organisations/current/invitations")).body as { invitations: { email: string }[] }
  expect(invA.invitations.map((i) => i.email)).toContain(INVITATION_EMAIL)
  expect(JSON.stringify(invA)).not.toMatch(/token/i)

  const denied = await api(page, "/api/organisations/switch", "POST", { organisationId: "00000000-0000-4000-8000-000000000999" })
  expect(denied.status).toBe(403)
})
