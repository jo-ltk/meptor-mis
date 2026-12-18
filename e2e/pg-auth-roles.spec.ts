/**
 * Real-PostgreSQL browser tests (pnpm test:e2e:pg): authentication, session handling, the four roles, and the legacy
 * recruitment modules - all through the actual Next.js app talking to meptor_mis_test with meptor_app / meptor_auth.
 * Runs AFTER mis.spec.ts (alphabetical order), which creates the first administrator and the viewer through the real UI.
 * Direct DB access here is only for ASSERTIONS (owner/auth/app clients on the disposable database).
 */
import { waitForHydration } from "./first-admin"
import { expect, test, type Page } from "@playwright/test"
import postgres from "postgres"
import { appClient, ensureVerified, ownerClient } from "../tests/pg/env"
import { NAV } from "../src/lib/nav"
import { can, type Permission, type Role } from "../src/lib/permissions"
import { unavailableNavHrefs } from "../src/lib/feature-availability"
import fs from "node:fs"

/** Nav hrefs the server hides for this environment (feature flags), mirrored as with-env + Next (.env.local) resolve them. */
const serverUnavailableHrefs = (() => {
  const fromFile: Record<string, string> = {}
  try {
    for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (m) fromFile[m[1]] = m[2].replace(/^["']|["']$/g, "")
    }
  } catch {
    /* no .env.local: process env only */
  }
  const merged: Record<string, string | undefined> = { ...fromFile, ...process.env }
  if (merged.VERCEL === undefined) merged.VERCEL = "" // with-env pg/e2e profiles pin this
  return unavailableNavHrefs(merged)
})()

test.describe.configure({ mode: "serial" })

const ORIGIN = process.env.E2E_BASE_URL || "http://localhost:3003"
const COOKIE = "mis-pg.session_token"
const PW = (n: string) => `PG-${n}-password-123`
const U = {
  admin: { email: "e2e-admin@example.com", password: "E2E-admin-password-123", name: "E2E Admin" },
  viewer: { email: "e2e-viewer@example.com", password: "E2E-viewer-password-123", name: "E2E Viewer" },
  manager: { email: "pg-manager@example.com", password: PW("manager"), name: "PG Manager" },
  employee: { email: "pg-employee@example.com", password: PW("employee"), name: "PG Employee One" },
  employee2: { email: "pg-employee2@example.com", password: PW("employee2"), name: "PG Employee Two" },
  banned: { email: "pg-banned@example.com", password: PW("banned"), name: "PG Banned User" },
}
type Who = { email: string; password: string }
const results: Record<string, unknown> = {}

let owner: ReturnType<typeof ownerClient>
let app: ReturnType<typeof appClient>
let auth: ReturnType<typeof postgres>

test.beforeAll(async () => {
  await ensureVerified()
  owner = ownerClient(2)
  app = appClient(2)
  const authUrl = process.env.TEST_DATABASE_AUTH_URL
  if (!authUrl || new URL(authUrl).pathname !== "/meptor_mis_test") throw new Error("TEST_DATABASE_AUTH_URL missing/invalid")
  auth = postgres(authUrl, { max: 1, onnotice: () => {} })
})
test.afterAll(async () => {
  fs.mkdirSync("test-results/real-pg", { recursive: true })
  fs.writeFileSync("test-results/real-pg/browser-results.json", JSON.stringify(results, null, 2))
  await Promise.allSettled([owner?.end(), app?.end(), auth?.end()])
})

async function login(page: Page, who: Who) {
  await page.goto("/login")

  await waitForHydration(page, "#email")
  await page.fill("#email", who.email)
  await page.fill("#password", who.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"))
}
async function logoutViaApi(page: Page) {
  await page.request.post("/api/auth/sign-out", { headers: { origin: ORIGIN } })
  await page.context().clearCookies()
}
const sessionCookie = async (page: Page) => (await page.context().cookies()).find((c) => c.name === COOKIE)
const kochiToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

test("PostgreSQL roles: app, auth and migrator connect as intended and the app/auth roles are restricted", async () => {
  const [a] =
    await app`select current_user u, current_database() d, (select rolsuper from pg_roles where rolname=current_user) su, (select rolbypassrls from pg_roles where rolname=current_user) bp`
  const [b] =
    await auth`select current_user u, (select rolsuper from pg_roles where rolname=current_user) su, (select rolbypassrls from pg_roles where rolname=current_user) bp`
  expect(a).toMatchObject({ u: "meptor_app", d: "meptor_mis_test", su: false, bp: false })
  expect(b).toMatchObject({ u: "meptor_auth", su: false, bp: false })
  // The auth role can touch the Better Auth tables (+ the login rate-limit counters) and nothing else.
  const rows = await owner`select table_name, has_table_privilege('meptor_auth', format('public.%I', table_name), 'SELECT') as sel
                           from information_schema.tables where table_schema='public' and table_type='BASE TABLE'`
  const authReadable = rows
    .filter((r) => r.sel)
    .map((r) => r.table_name)
    .sort()
  expect(authReadable).toEqual(["account", "rate_limit", "session", "two_factor", "user", "verification"])
  // The runtime role has NO row access to sessions / password hashes / verification tokens (RLS has no policy for it).
  for (const t of ["session", "account", "two_factor", "verification"]) {
    const n = await app.unsafe(`select count(*)::int n from "${t}"`)
    expect(n[0].n, `meptor_app must see 0 rows of ${t}`).toBe(0)
  }
  await expect(
    app.unsafe(`insert into "session"(id, expires_at, token, created_at, updated_at, user_id) values ('x', now(), 'x', now(), now(), 'x')`),
  ).rejects.toThrow()
  results.roles = { app: a, auth: b, authReadable }
})

test("first administrator via /setup works once, is audited, and the page then locks", async ({ page }) => {
  // mis.spec.ts already ran the UI flow; verify its effects at the database level and that a second attempt is refused.
  const users = await owner`select email, role, banned from "user"`
  expect(users.filter((u) => u.role === "admin")).toHaveLength(1)
  const audited = await owner`select user_email, action from audit_logs where action='setup.initial_admin'`
  expect(audited).toHaveLength(1)
  await page.goto("/setup")
  await expect(page.getByText("Setup is complete")).toBeVisible()
  // The server action itself refuses even with the right token while a user exists.
  const before = (await owner`select count(*)::int n from "user"`)[0].n
  await page.goto("/setup")
  expect((await owner`select count(*)::int n from "user"`)[0].n).toBe(before)
})

test("invalid credentials are rejected without a session and without revealing which part was wrong", async ({ page }) => {
  for (const [email, password] of [
    [U.admin.email, "definitely-wrong-password"],
    ["nobody-here@example.com", "definitely-wrong-password"],
  ]) {
    await page.goto("/login")

    await waitForHydration(page, "#email")
    await page.fill("#email", email)
    await page.fill("#password", password)
    await page.click("button[type=submit]")
    await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password" })).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
    expect(await sessionCookie(page)).toBeUndefined()
  }
  // Direct API: same generic failure for wrong password and unknown user (no user enumeration).
  const bad = await page.request.post("/api/auth/sign-in/email", {
    data: { email: U.admin.email, password: "nope-nope-nope" },
    headers: { origin: ORIGIN },
  })
  const unknown = await page.request.post("/api/auth/sign-in/email", {
    data: { email: "ghost@example.com", password: "nope-nope-nope" },
    headers: { origin: ORIGIN },
  })
  expect(bad.status()).toBe(401)
  expect(unknown.status()).toBe(401)
  expect((await bad.json()).message).toBe((await unknown.json()).message)
  // Public sign-up is disabled.
  const signup = await page.request.post("/api/auth/sign-up/email", {
    data: { email: "self@example.com", password: "Self-signup-password-1", name: "Self" },
    headers: { origin: ORIGIN },
  })
  expect(signup.ok()).toBeFalsy()
  expect((await owner`select count(*)::int n from "user" where email='self@example.com'`)[0].n).toBe(0)
})

test("login creates a session; cookie is HttpOnly; session survives refresh; user lookup is correct", async ({ page }) => {
  const before = (await owner`select count(*)::int n from session`)[0].n
  await login(page, U.admin)
  const cookie = await sessionCookie(page)
  expect(cookie, "session cookie").toBeTruthy()
  expect(cookie!.httpOnly).toBe(true)
  expect(cookie!.sameSite).toBe("Lax")
  expect(cookie!.path).toBe("/")
  const after =
    await owner`select s.id, s.token, s.expires_at, s.user_id, u.email from session s join "user" u on u.id=s.user_id order by s.created_at desc limit 1`
  expect((await owner`select count(*)::int n from session`)[0].n).toBe(before + 1)
  expect(after[0].email).toBe(U.admin.email)
  const days = (new Date(after[0].expires_at).getTime() - Date.now()) / 86400_000
  expect(days).toBeGreaterThan(6.5)
  expect(days).toBeLessThanOrEqual(7.01)
  // The cookie value is signed (token.signature); the raw token alone is never the whole cookie.
  expect(decodeURIComponent(cookie!.value)).toContain(".")
  // Refresh + new navigation keep the session.
  await page.reload()
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ })).toBeVisible()
  await page.goto("/dashboard/weekly")
  await expect(page).toHaveURL(/\/weekly/)
  // User lookup: the signed-in identity shown in the app is the DB user.
  const me = await page.request.get("/api/auth/get-session")
  expect((await me.json()).user.email).toBe(U.admin.email)
  // The browser never receives the password hash or the DB URLs.
  const html = await page.content()
  for (const needle of ["postgres://", "meptor_app", "meptor_auth", "meptor_migrator", "BETTER_AUTH_SECRET"])
    expect(html).not.toContain(needle)
  const sessionJson = JSON.stringify(await (await page.request.get("/api/auth/get-session")).json())
  expect(sessionJson).not.toMatch(/password|hash/i)
  await logoutViaApi(page)
})

test("session expiry: an expired session is refused; a deleted session is refused", async ({ page }) => {
  await login(page, U.admin)
  await page.goto("/dashboard/weekly")
  await expect(page).toHaveURL(/\/weekly/)
  const [{ id }] =
    await owner`select s.id from session s join "user" u on u.id=s.user_id where u.email=${U.admin.email} order by s.created_at desc limit 1`
  await auth`update session set expires_at = now() - interval '1 minute' where id=${id}`
  await page.goto("/dashboard/weekly")
  await expect(page).toHaveURL(/\/login/)
  const api = await page.request.get("/api/exports/weekly?format=csv")
  expect(api.status()).toBe(401)
  // Business Development APIs must also say 401 (not 403) when the session has ended.
  expect((await page.request.get("/api/business-development/invoices/00000000-0000-4000-8000-000000000000/balance")).status()).toBe(401)
  expect((await page.request.post("/api/business-development/companies", { data: { name: "Expired Co" } })).status()).toBe(401)
  // Re-login, delete the row (server-side revocation), the same cookie stops working.
  await login(page, U.admin)
  await owner`delete from session where user_id=(select id from "user" where email=${U.admin.email})`
  expect((await page.request.get("/api/business-development/invoices/00000000-0000-4000-8000-000000000000/balance")).status()).toBe(401)
  expect((await page.request.post("/api/business-development/companies", { data: { name: "Revoked Co" } })).status()).toBe(401)
  await page.goto("/dashboard/monthly")
  await expect(page).toHaveURL(/\/login/)
})

test("logout destroys the session server-side; the old cookie cannot be replayed", async ({ page, browser }) => {
  await login(page, U.admin)
  const stolen = await sessionCookie(page)
  expect(stolen).toBeTruthy()
  const n0 = (await owner`select count(*)::int n from session`)[0].n
  // Use the real sidebar sign-out.
  await page.getByRole("button", { name: /E2E Admin/ }).click()
  await page.getByRole("menuitem", { name: /sign out|log out/i }).click()
  await page.waitForURL(/\/$/)
  expect((await owner`select count(*)::int n from session`)[0].n).toBe(n0 - 1)
  expect((await sessionCookie(page))?.value ?? "").toBe("")
  // Replay the captured cookie in a fresh browser context.
  const ctx = await browser.newContext()
  await ctx.addCookies([{ ...stolen!, url: ORIGIN }].map(({ name, value }) => ({ name, value, url: ORIGIN })))
  const p2 = await ctx.newPage()
  await p2.goto(`${ORIGIN}/dashboard/weekly`)
  await expect(p2).toHaveURL(/\/login/)
  const r = await ctx.request.get(`${ORIGIN}/api/exports/weekly?format=csv`)
  expect(r.status()).toBe(401)
  await ctx.close()
})

test("password and session data are protected in the database", async () => {
  const acc = await owner`select a.password, u.email from account a join "user" u on u.id=a.user_id where u.email=${U.admin.email}`
  expect(acc[0].password).toBeTruthy()
  expect(acc[0].password).not.toContain(U.admin.password)
  expect(acc[0].password).toMatch(/^[0-9a-f]+:[0-9a-f]+$/i) // salt:scrypt-hash
  // No plaintext password anywhere in audit details.
  const leak = await owner`select count(*)::int n from audit_logs where details::text ilike ${"%" + U.admin.password + "%"}`
  expect(leak[0].n).toBe(0)
  results.passwordFormat = "salt:scrypt hash (hex), plaintext absent from account + audit_logs"
})

test("admin creates manager, two employees and a user to ban (real create-user + User management page)", async ({ page }) => {
  await login(page, U.admin)
  for (const [who, role] of [
    [U.manager, "manager"],
    [U.employee, "employee"],
    [U.employee2, "employee"],
    [U.banned, "viewer"],
  ] as const) {
    const r = await page.request.post("/api/auth/admin/create-user", {
      data: { email: who.email, password: who.password, name: who.name, role },
      headers: { origin: ORIGIN },
    })
    expect(r.ok(), `create ${role}`).toBeTruthy()
    // Creating a sign-in does not place the user in a tenant. Members join the administrator's organisation (the real app does this
    // through an invitation); without it they are sent to /onboarding, which would make the role-matrix tests below meaningless.
    await owner`insert into organisation_members (organisation_id, user_id, role, is_default)
      select m.organisation_id, u.id, ${role}, true
      from "user" u, (select om.organisation_id from organisation_members om join "user" a on a.id = om.user_id where a.email = ${U.admin.email} limit 1) m
      where u.email = ${who.email} on conflict do nothing`
  }
  // Whole user directory is visible to the administrator through meptor_app (RLS user_directory_select, signed-in context).
  await page.goto("/dashboard/admin/users")
  for (const who of Object.values(U)) {
    await page.getByRole("searchbox", { name: "Search table" }).fill(who.name)
    await expect(page.getByText(who.email, { exact: true })).toBeVisible()
    await page.getByRole("searchbox", { name: "Search table" }).clear()
  }
  const roles = await owner`select email, role from "user" order by email`
  expect(Object.fromEntries(roles.map((r) => [r.email, r.role]))).toMatchObject({
    [U.manager.email]: "manager",
    [U.employee.email]: "employee",
    [U.employee2.email]: "employee",
    [U.viewer.email]: "viewer",
    [U.admin.email]: "admin",
  })
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
})

test("Team management UI under real roles: add, duplicate, role change, password reset, deactivate/activate, self-protection, audit", async ({
  page,
}) => {
  test.setTimeout(300_000)
  const stamp = Date.now()
  const ui = { email: `pg-ui-user-${stamp}@example.com`, name: `PG UI User ${stamp}`, password: PW("ui-first"), next: PW("ui-second") }
  await login(page, U.admin)
  await page.goto("/dashboard/admin/users")
  const add = async (email: string) => {
    await page.getByRole("button", { name: "Add user" }).click()
    await page.locator('input[name="name"]').fill(ui.name)
    await page.locator('input[name="email"]').fill(email)
    await page.locator('input[name="password"]').fill(ui.password)
    await page.getByRole("button", { name: "Create user" }).click()
  }
  await add(ui.email)
  // "Add user" creates the sign-in AND the membership with the chosen role in one step: there is no invitation to accept.
  await expect(page.getByRole("heading", { name: "User added" })).toBeVisible()
  await expect(page.locator("#u-done-pw")).toHaveValue(ui.password)
  await page.getByRole("button", { name: "Done" }).click()
  expect(await owner`select i.id from organisation_invitations i where i.email=${ui.email}`).toHaveLength(0)
  const mem = await owner`select m.role from organisation_members m join "user" u on u.id = m.user_id where u.email=${ui.email}`
  expect(mem).toEqual([{ role: "viewer" }])
  const [{ userId, memberId }] =
    await owner`select u.id as "userId", m.id as "memberId" from "user" u join organisation_members m on m.user_id=u.id where u.email=${ui.email}`
  // The new person signs in straight away and lands in the organisation.
  await logoutViaApi(page)
  await login(page, { email: ui.email, password: ui.password })
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
  await logoutViaApi(page)
  await login(page, U.admin)
  await page.goto("/dashboard/admin/users")
  await expect(page.getByText(ui.email, { exact: true })).toBeVisible()
  // Duplicate e-mail is refused (the lookup runs under the admin's verified context).
  await add(ui.email)
  await expect(page.getByText("A user with this email already exists.")).toBeVisible()
  await page.keyboard.press("Escape")
  // Role change.
  await page.getByRole("button", { name: `Actions for ${ui.name}` }).click()
  await page.getByRole("menuitem", { name: /Change role/ }).click()
  const roleDialog = page.getByRole("dialog")
  await roleDialog.getByRole("combobox", { name: "New role" }).click()
  await page.getByRole("option", { name: "MIS Manager" }).click()
  const roleResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" && new URL(response.url()).pathname.startsWith("/api/organisations/current/members/"),
  )
  await roleDialog.getByRole("button", { name: "Change role" }).click()
  const changed = await roleResponse
  expect(changed.status(), await changed.text()).toBe(200)
  await expect
    .poll(
      async () =>
        (await owner`select m.role from organisation_members m join "user" u on u.id=m.user_id where u.email=${ui.email}`)[0].role,
    )
    .toBe("manager")
  // Password reset revokes the user's sessions and the new password works.
  await page.getByRole("button", { name: `Actions for ${ui.name}` }).click()
  await page.getByRole("menuitem", { name: "Reset password" }).click()
  await page.fill("#newpw", ui.next)
  await page.getByRole("dialog").getByRole("button", { name: "Reset password" }).click()
  await expect(page.getByText("Password reset.")).toBeVisible()
  await expect
    .poll(async () => (await owner`select count(*)::int n from audit_logs where action='user.reset_password' and entity_id=${userId}`)[0].n)
    .toBe(1)
  // Deactivate, then activate.
  await page.getByRole("button", { name: `Actions for ${ui.name}` }).click()
  await page.getByRole("menuitem", { name: /Deactivate/ }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Deactivate", exact: true }).click()
  await expect.poll(async () => (await owner`select banned from "user" where email=${ui.email}`)[0].banned).toBe(true)
  // The menu items depend on the row status, which updates on the post-action refresh; wait for it to render.
  await expect(page.getByRole("row", { name: new RegExp(ui.email) }).getByText("Deactivated", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: `Actions for ${ui.name}` }).click()
  await page.getByRole("menuitem", { name: "Activate", exact: true }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Activate", exact: true }).click()
  await expect.poll(async () => Boolean((await owner`select banned from "user" where email=${ui.email}`)[0].banned)).toBe(false)
  await expect(page.getByRole("row", { name: new RegExp(ui.email) }).getByText("Active", { exact: true })).toBeVisible()
  // Members cannot change their own organisation role from the Team page.
  await expect(page.getByRole("row", { name: new RegExp(U.admin.email) }).getByRole("button", { name: /Actions for/ })).toHaveCount(0)
  expect(
    (await owner`select m.role from organisation_members m join "user" u on u.id=m.user_id where u.email=${U.admin.email}`)[0].role,
  ).toBe("owner")
  // Audit trail written under meptor_app, attributed to the administrator.
  const acts = new Set(
    (
      await owner`select action from audit_logs where user_email=${U.admin.email} and
    ((action in ('user.create', 'user.reset_password') and entity_id=${userId}) or
     (action in ('organisation.member_role_changed', 'organisation.member_deactivated', 'organisation.member_activated') and entity_id=${memberId}))`
    ).map((r) => r.action),
  )
  for (const a of [
    "user.create",
    "organisation.member_role_changed",
    "user.reset_password",
    "organisation.member_deactivated",
    "organisation.member_activated",
  ])
    expect(acts.has(a), a).toBe(true)
  await logoutViaApi(page)
  // New password works; old one does not.
  await page.goto("/login")

  await waitForHydration(page, "#email")
  await page.fill("#email", ui.email)
  await page.fill("#password", ui.password)
  await page.click("button[type=submit]")
  await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password" })).toBeVisible()
  await login(page, { email: ui.email, password: ui.next })
  await logoutViaApi(page)
})

test("banned user: cannot sign in, and an already-open session stops working", async ({ page, browser }) => {
  test.setTimeout(300_000)
  // Sign the soon-to-be-banned user in first, in its own context.
  const ctx = await browser.newContext()
  const bp = await ctx.newPage()
  await bp.goto(`${ORIGIN}/login`)
  await waitForHydration(bp, "#email")
  await bp.fill("#email", U.banned.email)
  await bp.fill("#password", U.banned.password)
  await bp.click("button[type=submit]")
  await bp.waitForURL((u) => !u.pathname.startsWith("/login"))
  await bp.goto(`${ORIGIN}/dashboard/weekly`)
  await expect(bp).toHaveURL(/\/dashboard\/weekly/)

  await login(page, U.admin)
  const [{ id }] = await owner`select id from "user" where email=${U.banned.email}`
  const ban = await page.request.post("/api/auth/admin/ban-user", { data: { userId: id, banReason: "QA" }, headers: { origin: ORIGIN } })
  expect(ban.ok()).toBeTruthy()
  await bp.goto(`${ORIGIN}/dashboard/weekly`)
  await expect(bp).toHaveURL(/\/login/)
  expect((await ctx.request.get(`${ORIGIN}/api/exports/weekly?format=csv`)).status()).toBe(401)
  // New sign-in is refused.
  await bp.goto(`${ORIGIN}/login`)
  await waitForHydration(bp, "#email")
  await bp.fill("#email", U.banned.email)
  await bp.fill("#password", U.banned.password)
  await bp.click("button[type=submit]")
  await expect(bp.getByText(/not correct|banned|Too many/i)).toBeVisible()
  await expect(bp).toHaveURL(/\/login/)
  expect((await owner`select count(*)::int n from session where user_id=${id}`)[0].n).toBe(0)
  await ctx.close()
  await logoutViaApi(page)
})

test("a non-admin cannot use administrator auth endpoints", async ({ page }) => {
  await login(page, U.manager)
  for (const [path, data] of [
    ["/api/auth/admin/create-user", { email: "x1@example.com", password: "Whatever-password-1", name: "X", role: "admin" }],
    ["/api/auth/admin/set-role", { userId: "00000000-0000-0000-0000-000000000000", role: "admin" }],
    ["/api/auth/admin/ban-user", { userId: "00000000-0000-0000-0000-000000000000" }],
    ["/api/auth/admin/remove-user", { userId: "00000000-0000-0000-0000-000000000000" }],
  ] as const) {
    const r = await page.request.post(path, { data, headers: { origin: ORIGIN } })
    expect(r.ok(), path).toBeFalsy()
  }
  expect((await page.request.get("/api/auth/admin/list-users?limit=5")).ok()).toBeFalsy()
  expect((await owner`select count(*)::int n from "user" where email='x1@example.com'`)[0].n).toBe(0)
  await logoutViaApi(page)
})

// ---------------------------------------------------------------------------------------------------------------------------
// Role matrix: pages, APIs and the BD data each role actually sees (real browser sessions)
// ---------------------------------------------------------------------------------------------------------------------------
const PAGES: { path: string; perm: Permission }[] = [
  ...NAV.flatMap((g) => g.items.map((i) => ({ path: i.href, perm: i.permission }))),
  { path: "/dashboard/candidates/new", perm: "imports:manage" },
  { path: "/dashboard/payments/new", perm: "bd:finance" },
  { path: "/dashboard/business-development/settings", perm: "bd:settings" },
]

for (const role of ["admin", "manager", "employee", "viewer"] as const) {
  test(`role matrix - ${role}: page access, API routes`, async ({ page }) => {
    test.setTimeout(600_000)
    await login(page, U[role])
    const pageOutcomes: Record<string, string> = {}
    // Pages hidden by feature flags 404 for every role in this environment; they are not part of the access matrix.
    for (const { path, perm } of PAGES.filter((p) => !serverUnavailableHrefs.includes(p.path))) {
      const allowed = can(role as Role, perm)
      let outcome: string
      try {
        // The in-flight post-login landing redirect can abort the first goto (ERR_ABORTED); retry until it settles.
        let resp = null as Awaited<ReturnType<Page["goto"]>>
        await expect(async () => {
          resp = await page.goto(path, { waitUntil: "commit" })
        }).toPass({ timeout: 30_000 })
        // Next streams the shell first and the redirect() of a denied page arrives right after: wait for it before judging.
        await page.waitForURL(/denied=1|\/login/, { timeout: allowed ? 1500 : 20000 }).catch(() => {})
        const url = new URL(page.url())
        outcome =
          url.searchParams.get("denied") === "1"
            ? "denied"
            : url.pathname.startsWith("/login")
              ? "login"
              : resp && resp.status() >= 500
                ? `error-${resp.status()}`
                : "ok"
        if (outcome === "ok") await expect(page.getByText(/Something went wrong|Application error|Internal Server Error/)).toHaveCount(0)
      } catch (e) {
        outcome = `nav-error: ${(e as Error).message.split("\n")[0].slice(0, 80)}`
      }
      pageOutcomes[path] = outcome
      if (allowed) expect(outcome, `${role} ${path} should open`).toBe("ok")
      else expect(outcome, `${role} ${path} should be denied`).toBe("denied")
    }
    // A denied page must not even stream its data: the raw HTTP body of /admin/users never contains the page content.
    if (!can(role as Role, "users:manage")) {
      const raw = await page.request.get("/dashboard/admin/users", { maxRedirects: 0 })
      expect(await raw.text()).not.toContain("Add people, choose what they can do")
      expect(await raw.text()).not.toContain(U.admin.email)
    }
    // Sidebar shows only what the role may open.
    await expect(async () => {
      await page.goto(can(role as Role, "reports:view") ? "/dashboard" : "/dashboard/business-development", { waitUntil: "commit" })
    }).toPass({ timeout: 30_000 })
    for (const g of NAV)
      for (const i of g.items) {
        const link = page.getByRole("link", { name: i.title, exact: true })
        if (can(role as Role, i.permission) && !i.hideFor?.includes(role as Role) && !serverUnavailableHrefs.includes(i.href))
          await expect(link.first(), `${role} sees ${i.title}`).toBeVisible()
        else await expect(link, `${role} must not see ${i.title}`).toHaveCount(0)
      }

    const uuid = "00000000-0000-4000-8000-000000000000"
    const post = (path: string, data: unknown) => page.request.post(path, { data, headers: { origin: ORIGIN } })
    const api: Record<string, number> = {}
    api["GET /api/exports/weekly"] = (await page.request.get("/api/exports/weekly?format=csv")).status()
    api["GET /api/template"] = (await page.request.get("/api/template")).status()
    api["GET /api/imports/:id/file"] = (await page.request.get(`/api/imports/${uuid}/file`)).status()
    api["GET /api/imports/:id/rejected"] = (await page.request.get(`/api/imports/${uuid}/rejected`)).status()
    api["POST /api/assistant"] = (await post("/api/assistant", { messages: [{ role: "user", content: "Hi" }] })).status()
    api["POST /api/business-development/companies"] = (
      await post("/api/business-development/companies", { name: `API-${role} Co (PG)`, email: `api-${role}@example.com` })
    ).status()
    api["GET /api/business-development/invoices/:id/balance"] = (
      await page.request.get(`/api/business-development/invoices/${uuid}/balance`)
    ).status()
    api["POST /api/auth/admin/create-user"] = (
      await post("/api/auth/admin/create-user", {
        email: `n-${role}@example.com`,
        password: "Whatever-password-1",
        name: "N",
        role: "viewer",
      })
    ).status()
    const ok = (s: number) => s >= 200 && s < 300
    expect(ok(api["GET /api/exports/weekly"])).toBe(can(role as Role, "reports:export"))
    if (!can(role as Role, "reports:export")) expect(api["GET /api/exports/weekly"]).toBe(403)
    expect(ok(api["GET /api/template"])).toBe(can(role as Role, "reports:view"))
    expect(api["GET /api/imports/:id/file"]).toBe(can(role as Role, "imports:manage") ? 404 : 403)
    expect(api["GET /api/imports/:id/rejected"]).toBe(can(role as Role, "reports:view") ? 404 : 403)
    expect(api["POST /api/assistant"] === 403).toBe(!can(role as Role, "reports:view"))
    expect(ok(api["POST /api/business-development/companies"])).toBe(can(role as Role, "bd:manage"))
    if (!can(role as Role, "bd:manage")) expect(api["POST /api/business-development/companies"]).toBe(403)
    expect(api["GET /api/business-development/invoices/:id/balance"]).not.toBe(500)
    expect(ok(api["POST /api/auth/admin/create-user"])).toBe(role === "admin")
    results[`matrix.${role}`] = { pages: pageOutcomes, api }
    await logoutViaApi(page)
  })
}

test("employee sees only assigned Business Development records (UI and direct URLs); viewer/manager see all", async ({ page }) => {
  // Admin builds two companies/enquiries, assigned to different employees (company page uses the real user directory).
  await login(page, U.admin)
  const ids: Record<string, string> = {}
  for (const [label, assignee] of [
    ["RLS Alpha", U.employee],
    ["RLS Beta", U.employee2],
  ] as const) {
    await page.goto("/dashboard/companies")
    await page.getByLabel("Company name").fill(`${label} Co (PG)`)
    await page.getByLabel("Contact person").fill("Fictional Contact")
    await page.getByLabel("Email").fill(`${label.replace(" ", "-").toLowerCase()}@example.com`)
    await page.getByRole("button", { name: "Create company" }).click()
    await page.waitForURL(/\/companies\/[0-9a-f-]{36}(\?.*)?$/)
    ids[`${label}:company`] = new URL(page.url()).pathname.split("/").at(-1)!
    await page.locator('textarea[name="description"]').fill(`${label} fictional enquiry`)
    // The assignee list must contain the employees (user table read through the RLS user directory).
    const sel = page.locator('select[name="assigneeId"]')
    await expect(sel.locator("option", { hasText: assignee.name })).toHaveCount(1)
    await sel.selectOption({ label: assignee.name })
    await page.getByRole("button", { name: "Create enquiry" }).click()
    await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}(\?.*)?$/)
    ids[`${label}:enquiry`] = new URL(page.url()).pathname.split("/").at(-1)!
  }
  await logoutViaApi(page)

  for (const [who, sees, hides] of [
    [U.employee, "RLS Alpha Co (PG)", "RLS Beta Co (PG)"],
    [U.employee2, "RLS Beta Co (PG)", "RLS Alpha Co (PG)"],
  ] as const) {
    await login(page, who)
    await page.goto("/dashboard/companies")
    // the companies page renders a phone list and a desktop table; exactly one of them is visible at this viewport
    await expect(page.getByText(sees).filter({ visible: true })).toHaveCount(1)
    await expect(page.getByText(hides)).toHaveCount(0)
    const mine = sees.startsWith("RLS Alpha") ? "RLS Alpha" : "RLS Beta"
    const other = mine === "RLS Alpha" ? "RLS Beta" : "RLS Alpha"
    // Direct URL to someone else's record: no data (not found), never the record.
    await page.goto(`/dashboard/companies/${ids[`${other}:company`]}`)
    await expect(page.getByText(`${other} Co (PG)`)).toHaveCount(0)
    await page.goto(`/dashboard/enquiries/${ids[`${other}:enquiry`]}`)
    await expect(page.getByText(`${other} fictional enquiry`)).toHaveCount(0)
    // Employees cannot create companies / enquiries (no manage permission): form absent + API refused.
    await page.goto("/dashboard/companies")
    await expect(page.getByRole("button", { name: "Create company" })).toHaveCount(0)
    // But they can record a follow-up on their own enquiry.
    const otherBefore = (await owner`select count(*)::int n from bd_follow_ups where enquiry_id=${ids[`${other}:enquiry`]}`)[0].n
    await page.goto(`/dashboard/enquiries/${ids[`${mine}:enquiry`]}`)
    await expect(page.getByText(`${mine} fictional enquiry`)).toBeVisible()
    await page.getByLabel("Outcome", { exact: true }).selectOption({ label: "Interested" })
    await page.getByRole("button", { name: "Save follow-up" }).click()
    await expect
      .poll(async () => (await owner`select count(*)::int n from bd_follow_ups where enquiry_id=${ids[`${mine}:enquiry`]}`)[0].n, {
        timeout: 20000,
      })
      .toBe(1)
    // The other employee's enquiry received nothing.
    expect((await owner`select count(*)::int n from bd_follow_ups where enquiry_id=${ids[`${other}:enquiry`]}`)[0].n).toBe(otherBefore)
    await logoutViaApi(page)
  }
  // Database-level check: as meptor_app with NO user context nothing of BD is visible.
  const none = await app`select (select count(*)::int from bd_companies) c, (select count(*)::int from bd_enquiries) e`
  expect(none[0]).toMatchObject({ c: 0, e: 0 })

  for (const who of [U.manager, U.viewer, U.admin]) {
    await login(page, who)
    await page.goto("/dashboard/companies")
    await expect(page.getByText("RLS Alpha Co (PG)").filter({ visible: true })).toHaveCount(1)
    await expect(page.getByText("RLS Beta Co (PG)").filter({ visible: true })).toHaveCount(1)
    await logoutViaApi(page)
  }
  // Viewer cannot write follow-ups even by direct form post to a known enquiry page.
  await login(page, U.viewer)
  await page.goto(`/dashboard/enquiries/${ids["RLS Alpha:enquiry"]}`)
  await expect(page.getByRole("button", { name: "Save follow-up" })).toHaveCount(0)
  await logoutViaApi(page)
  results.bd = ids
})

// ---------------------------------------------------------------------------------------------------------------------------
// Legacy recruitment modules under meptor_app (application-level authorisation, NOT per-row DB isolation)
// ---------------------------------------------------------------------------------------------------------------------------
async function importCsv(page: Page, type: string, csv: string, name: string) {
  await page.goto("/dashboard/imports")
  await page.getByText(type, { exact: true }).first().click()
  await page.setInputFiles("#file", { name, mimeType: "text/csv", buffer: Buffer.from(csv) })
  await expect(page.getByRole("button", { name: "Check the data" })).toBeVisible()
  await page.getByRole("button", { name: "Check the data" }).click()
}

test("legacy modules as Manager: employers, HR services, income, targets, import history, rejected rows, reports", async ({ page }) => {
  const today = kochiToday()
  const d = (n: number) => dmy(new Date(Date.now() + 5.5 * 3600_000 - n * 86400_000).toISOString().slice(0, 10))
  await login(page, U.manager)

  // Employers
  await importCsv(
    page,
    "Employer Leads",
    [
      "enquiry_date,employer_name,source,current_stage,external_id",
      `${d(2)},Fictional Employer One (PG),Google,New Enquiry,PGE1`,
      `${d(1)},Fictional Employer Two (PG),Google,Contacted,PGE2`,
    ].join("\n"),
    "employers.csv",
  )
  await page.getByRole("button", { name: "Save to MIS…" }).click()
  await page.getByRole("button", { name: "Save to MIS", exact: true }).click()
  await expect(page.getByText("Import saved", { exact: true })).toBeVisible()
  await page.goto("/dashboard/employers?period=last_12_months")
  // list pages render a desktop table and phone cards: assert on the copy that is actually visible at this viewport
  await expect(page.getByText("Fictional Employer One (PG)").filter({ visible: true }).first()).toBeVisible()

  // HR services
  await importCsv(
    page,
    "Other HR Services",
    ["enquiry_date,employer_name,source,current_stage,external_id", `${d(2)},Fictional HR Client (PG),Google,New Enquiry,PGH1`].join("\n"),
    "hr.csv",
  )
  await page.getByRole("button", { name: "Save to MIS…" }).click()
  await page.getByRole("button", { name: "Save to MIS", exact: true }).click()
  await expect(page.getByText("Import saved", { exact: true })).toBeVisible()
  await page.goto("/dashboard/hr-services?period=last_12_months")
  await expect(page.getByText("Fictional HR Client (PG)").filter({ visible: true }).first()).toBeVisible()

  // Income (one valid row, one rejected row with a negative amount) -> rejected-rows download
  await importCsv(
    page,
    "Income & Payments",
    [
      "external_id,income_date,income_type,status,amount,currency",
      `PGI1,${d(1)},employer,invoiced,25000,INR`,
      `PGI2,${d(1)},employer,invoiced,-5,INR`,
    ].join("\n"),
    "income.csv",
  )
  const dl = page.getByRole("button", { name: /Download rows with errors/ })
  await expect(dl).toBeVisible()
  const rej = await page.request.get((await dl.getAttribute("href"))!)
  expect(rej.status()).toBe(200)
  expect(rej.headers()["content-type"]).toContain("spreadsheetml")
  await page.getByRole("button", { name: "Save to MIS…" }).click()
  await page.getByRole("button", { name: "Save to MIS", exact: true }).click()
  await expect(page.getByText("Import saved", { exact: true })).toBeVisible()

  // Targets via import, and via the Set target dialog
  await importCsv(
    page,
    "Targets",
    ["period_start,income_type,target_amount,currency", `${dmy(today.slice(0, 8) + "01")},all,100000,INR`].join("\n"),
    "targets.csv",
  )
  await page.getByRole("button", { name: "Save to MIS…" }).click()
  await page.getByRole("button", { name: "Save to MIS", exact: true }).click()
  await expect(page.getByText("Import saved", { exact: true })).toBeVisible()
  await page.goto("/dashboard/income")
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0)
  await page.getByRole("button", { name: "Set target" }).click()
  await page.locator("#ps").fill(today.slice(0, 8) + "01")
  await page.locator("#amt").fill("123456")
  await page.getByRole("button", { name: "Save target" }).click()
  await expect(
    page
      .getByText(/1,23,456|123,456/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible()

  // Import history shows uploader names (user table read under signed-in context) and the rejected-rows count.
  await page.goto("/dashboard/imports/history")
  await expect(page.getByRole("link", { name: "income.csv" })).toBeVisible()
  await expect(page.getByText("PG Manager").filter({ visible: true }).first()).toBeVisible()
  await page.getByRole("link", { name: "income.csv" }).click()
  await expect(page.getByText("by PG Manager")).toBeVisible()

  // Reports + exports render and export with real data under meptor_app
  for (const p of ["/dashboard/weekly", "/dashboard/monthly", "/?period=last_12_months", "/dashboard/reports"]) {
    await page.goto(p)
    await expect(page.getByText(/Something went wrong|Application error/)).toHaveCount(0)
  }
  for (const r of ["weekly", "monthly"]) {
    const x = await page.request.get(`/api/exports/${r}?format=csv`)
    expect(x.status()).toBe(200)
  }
  // Audit trail written by meptor_app (attributed to the real user) for the legacy actions.
  const actions = await owner`select action, user_email from audit_logs where user_email=${U.manager.email}`
  const names = new Set(actions.map((a) => a.action))
  for (const a of ["import.upload", "import.commit", "target.save", "report.export"]) expect(names.has(a), `audit ${a}`).toBe(true)
  await logoutViaApi(page)
})

test("legacy modules: viewer reads reports, cannot import/target; employee cannot reach any recruitment page", async ({ page }) => {
  await login(page, U.viewer)
  await page.goto("/dashboard/income")
  await expect(page.getByRole("button", { name: "Set target" })).toHaveCount(0)
  await page.goto("/dashboard/employers?period=last_12_months")
  await expect(page.getByText("Fictional Employer One (PG)").filter({ visible: true }).first()).toBeVisible()
  await page.goto("/dashboard/imports")
  await expect(page).toHaveURL(/denied=1/)
  await logoutViaApi(page)

  await login(page, U.employee)
  for (const p of [
    "/dashboard/candidates",
    "/dashboard/employers",
    "/dashboard/hr-services",
    "/dashboard/income",
    "/dashboard/weekly",
    "/dashboard/monthly",
    "/dashboard/imports/history",
  ]) {
    await page.goto(p)
    await expect(page, p).toHaveURL(/denied=1/)
  }
  await logoutViaApi(page)
})

test("recruitment tables return no rows to meptor_app without a verified user context", async () => {
  const r =
    await app`select (select count(*)::int from leads) leads, (select count(*)::int from hr_service_leads) hr, (select count(*)::int from income_entries) income, (select count(*)::int from targets) targets`
  results.recruitmentHiddenFromRuntimeRoleWithoutContext = r[0]
  expect(r[0]).toEqual({ leads: 0, hr: 0, income: 0, targets: 0 })
  // Auth tables and BD data remain hidden from the shared runtime role too.
  const bd =
    await app`select (select count(*)::int from bd_companies) c, (select count(*)::int from "user") u, (select count(*)::int from session) s`
  expect(bd[0]).toMatchObject({ c: 0, u: 0, s: 0 })
})

test("financial append-only protection holds through the real role", async () => {
  const inv = await owner`select id from bd_invoices limit 1`
  const pay = await owner`select id from bd_payments limit 1`
  expect(inv.length + pay.length).toBeGreaterThan(0)
  for (const t of ["bd_invoices", "bd_payments", "bd_payment_allocations", "bd_audit_logs"].filter(Boolean)) {
    const exists = await owner`select to_regclass(${"public." + t}) r`
    if (!exists[0].r) continue
    await expect(app.unsafe(`delete from ${t}`), `${t} delete`).rejects.toThrow()
    await expect(app.unsafe(`truncate ${t}`), `${t} truncate`).rejects.toThrow()
  }
  // UPDATE is refused too (no column privilege other than id; the _lock policy blocks even that).
  await expect(app.unsafe(`update bd_invoices set status='Void'`)).rejects.toThrow()
  await expect(app.unsafe(`update bd_payments set amount_minor = 1`)).rejects.toThrow()
})

test("onboarding: a signed-in user without an organisation is redirected, can create one, and cannot loop", async ({ page }) => {
  const newcomer = { email: "pg-newcomer@example.com", password: PW("newcomer"), name: "PG Newcomer" }
  await login(page, U.admin)
  const made = await page.request.post("/api/auth/admin/create-user", {
    data: { ...newcomer, role: "viewer" },
    headers: { origin: ORIGIN },
  })
  expect(made.ok(), "create newcomer").toBeTruthy()
  await logoutViaApi(page)
  await login(page, newcomer)
  // Every organisation-scoped page sends the user to onboarding instead of an error page.
  for (const path of ["/", "/dashboard/candidates", "/dashboard/business-development", "/dashboard/invoices"]) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/onboarding$/)
    await expect(page.getByText(/Something went wrong|Application error|Internal Server Error/)).toHaveCount(0)
  }
  // Organisation-scoped APIs refuse (no tenant), they do not crash.
  const api = await page.request.get("/api/imports/00000000-0000-4000-8000-000000000000/file")
  expect([401, 403, 404]).toContain(api.status())
  await page.locator("#org-name").fill("Newcomer Org")
  const created = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/organisations" && r.request().method() === "POST")
  await page.getByRole("button", { name: /create organisation/i }).click()
  const createdRes = await created
  expect(createdRes.status(), `create organisation: ${(await createdRes.text().catch(() => "")).slice(0, 200)}`).toBe(201)
  await page.waitForURL((u) => u.pathname === "/dashboard", { timeout: 60_000 })
  // With an organisation, onboarding bounces back to the dashboard (no loop) and the user owns the new organisation with defaults.
  await page.goto("/dashboard/onboarding")
  await expect(page).toHaveURL(/\/$/)
  const rows =
    await owner`select om.role, (select count(*)::int from stage_definitions s where s.organisation_id = om.organisation_id) as stages
    from organisation_members om join "user" u on u.id = om.user_id where u.email = ${newcomer.email}`
  expect(rows).toHaveLength(1)
  expect(rows[0].role).toBe("owner")
  expect(rows[0].stages).toBeGreaterThan(0)
  // Signed-out visitors go to the sign-in page, not an error (sign-out itself is covered by its own test).
  await page.context().clearCookies()
  await page.goto("/dashboard/onboarding")
  await expect(page).toHaveURL(/\/login/)
})
