import ExcelJS from "exceljs"
import crypto from "node:crypto"
import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

test.describe.configure({ mode: "serial" })

// Same suite runs against the isolated PGlite server (3002) and the real-PostgreSQL server (3003, pnpm test:e2e:pg).
const ORIGIN = process.env.E2E_BASE_URL || "http://localhost:3002"
const SETUP_TOKEN = process.env.E2E_SETUP_TOKEN || "e2e-setup-token-not-secret"

const ADMIN = { email: "e2e-admin@example.com", password: "E2E-admin-password-123" }
const VIEWER = { email: "e2e-viewer@example.com", password: "E2E-viewer-password-123" }

function isoDaysAgo(n: number) {
  const d = new Date(Date.now() + 5.5 * 3600_000 - n * 86400_000)
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`
}
const workbookDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login")
  await waitForHydration(page, "#email")
  await page.fill("#email", who.email)
  await page.fill("#password", who.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { waitUntil: "commit" })
}

function authenticatorCode(uri: string, now = Date.now()) {
  const secret = new URL(uri).searchParams.get("secret") ?? ""
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const c of secret) bits += alphabet.indexOf(c).toString(2).padStart(5, "0")
  const bytes = Buffer.from(bits.match(/.{8}/g)?.map((x) => parseInt(x, 2)) ?? [])
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30000)))
  const digest = crypto.createHmac("sha1", bytes).update(counter).digest()
  const offset = digest[digest.length - 1] & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0")
}

/** Answers the app's shared confirmation popup (src/components/confirm-dialog.tsx), which replaced window.confirm. */
async function confirmPopup(page: Page, label = "Confirm") {
  const popup = page.getByRole("alertdialog").or(page.getByRole("dialog")).last()
  await expect(popup).toBeVisible()
  await popup.getByRole("button", { name: label, exact: true }).click()
  await expect(popup).toBeHidden()
}

test("signed-out visitors are sent to sign in; APIs refuse", async ({ page, request }) => {
  const loginResponse = await request.get("/login")
  expect(loginResponse.status()).toBe(200)
  const csp = loginResponse.headers()["content-security-policy"]
  expect(csp).toContain("default-src 'self'")
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).toContain("object-src 'none'")
  await page.goto("/dashboard/weekly")
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fweekly/)
  const r = await request.get("/api/template")
  expect(r.status()).toBe(401)
  const e = await request.get("/api/exports/weekly")
  expect(e.status()).toBe(401)
})

test("one-time setup creates the first administrator, then locks itself", async ({ page }) => {
  await page.goto("/setup")
  // Shared-DB suite: an earlier spec may already have created the canonical first admin
  // (e2e/first-admin.ts). Then setup must already be locked; the wrong-token flow below
  // only runs when this spec is the one creating the first administrator.
  if (
    !(await page
      .locator("#token")
      .isVisible()
      .catch(() => false))
  ) {
    await expect(page.getByText("Setup is complete")).toBeVisible()
    return
  }
  await waitForHydration(page, "#token")
  await page.fill("#token", "wrong-token")
  await page.fill("#name", "E2E Admin")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.fill("#confirm", ADMIN.password)
  await page.click("button[type=submit]")
  await expect(page.getByText("The setup token is not correct.")).toBeVisible()
  await page.fill("#token", SETUP_TOKEN)
  await page.click("button[type=submit]")
  await expect(page.getByText("Administrator created")).toBeVisible()
  await page.goto("/setup")
  await expect(page.getByText("Setup is complete")).toBeVisible()
})

test("MFA enrollment, rejected factor and recovery code sign-in", async ({ page }) => {
  await login(page, ADMIN)
  await page.goto("/dashboard/account/security")
  await page.getByLabel("Current password").fill(ADMIN.password)
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: "Set up authenticator" })).toBeEnabled()
  await page.getByRole("button", { name: "Set up authenticator" }).click()
  // The setup key is shown first (grouped in fours); the full otpauth:// link sits in the collapsed "Full setup link".
  const uri = ((await page.locator("details code").first().textContent()) ?? "").trim()
  expect(uri).toMatch(/^otpauth:\/\//)
  const initialCodes = await page
    .locator("code")
    .allInnerTexts()
    .then((xs) => xs.filter((x) => /^[A-Z0-9-]{8,}$/i.test(x)))
  const recovery = initialCodes[0]
  expect(recovery).toBeTruthy()
  await page.getByLabel("Six-digit code").fill("000000")
  await page.getByRole("button", { name: "Confirm and enable MFA" }).click()
  await expect(page.getByText("That authenticator code was not accepted.")).toBeVisible()
  await page.getByLabel("Six-digit code").fill(authenticatorCode(uri))
  await page.getByRole("button", { name: "Confirm and enable MFA" }).click()
  await expect(page.getByText("A second factor is required at sign-in.")).toBeVisible()
  await page.getByRole("button", { name: "E2E Admin" }).click()
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  await page.waitForURL(/\/($|login)/)
  if (!page.url().includes("/login")) await page.goto("/login")
  await waitForHydration(page, "#email")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.click("button[type=submit]")
  await expect(page).toHaveURL(/\/login\/two-factor/)
  // Verify a recovery code through the authenticated Better Auth endpoint; this also proves single-use consumption and session creation.
  const recoveryResponse = await page.request.post("/api/auth/two-factor/verify-backup-code", {
    data: { code: recovery },
    headers: { origin: ORIGIN },
  })
  expect(recoveryResponse.status(), await recoveryResponse.text()).toBe(200)
  await page.goto("/dashboard")
  await expect(page).toHaveURL(`${ORIGIN}/dashboard`)
  await page.goto("/dashboard/account/security")
  await page.getByLabel("Current password").fill(ADMIN.password)
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: "Rotate recovery codes" })).toBeEnabled()
  await page.getByRole("button", { name: "Rotate recovery codes" }).click()
  await confirmPopup(page, "Replace codes")
  await expect(page.getByText("All previous recovery codes are now invalid.")).toBeVisible()
  const replacement = await page
    .locator("code")
    .allInnerTexts()
    .then((xs) => xs.find((x) => /^[A-Z0-9-]{8,}$/i.test(x))!)
  expect(replacement).toBeTruthy()
  await page.getByRole("button", { name: "E2E Admin" }).click()
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  await page.waitForURL(/\/($|login)/)
  if (!page.url().includes("/login")) await page.goto("/login")
  await waitForHydration(page, "#email")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.click("button[type=submit]")
  await expect(page).toHaveURL(/\/login\/two-factor/)
  const oldCodeResponse = await page.request.post("/api/auth/two-factor/verify-backup-code", {
    data: { code: initialCodes[1] },
    headers: { origin: ORIGIN },
  })
  expect(oldCodeResponse.status()).not.toBe(200)
  const replacementResponse = await page.request.post("/api/auth/two-factor/verify-backup-code", {
    data: { code: replacement },
    headers: { origin: ORIGIN },
  })
  expect(replacementResponse.status()).toBe(200)
  await page.goto("/dashboard")
  await page.goto("/dashboard/account/security")
  await page.getByLabel("Current password").fill(ADMIN.password)
  await page.getByRole("button", { name: "Disable MFA" }).click()
  await confirmPopup(page, "Disable MFA")
  await expect(page.getByRole("button", { name: "Set up authenticator" })).toBeVisible()
})

async function ensureAdmin(page: Page) {
  await signInAsFirstAdmin(page)
  await page.goto("/dashboard")
  // The first administrator owns the organisation created during setup, so sign-in lands on the dashboard. A user without one is
  // redirected to /onboarding by the app itself; wait for whichever page the app chose instead of probing instantly.
  await page.waitForURL((u) => u.pathname === "/dashboard" || u.pathname.startsWith("/dashboard/onboarding"), { timeout: 60_000 })
  if (new URL(page.url()).pathname.startsWith("/dashboard/onboarding")) {
    await page.locator("#org-name").fill("E2E Default Org")
    await page.locator("#org-slug").fill("e2e-default-org")
    await page.getByRole("button", { name: /create organisation/i }).click()
    await page.waitForURL("/dashboard", { timeout: 60_000 })
  }
}

test("empty database shows a helpful empty state", async ({ page }) => {
  await ensureAdmin(page)
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening),/, level: 1 })).toBeVisible()
  await expect(page.getByText("No data yet")).toBeVisible()
  await expect(page.getByRole("link", { name: "Upload an Excel file" })).toBeVisible()
})

test("Excel/CSV import: upload, map columns, map an unknown stage, review, confirm", async ({ page }) => {
  test.setTimeout(300_000)
  // Use ensureAdmin so the test is independent of prior setup tests running first.
  await ensureAdmin(page)
  await page.goto("/dashboard/imports")
  await expect(page.getByText("Upload your Excel file", { exact: true })).toBeVisible()
  const importStamp = Date.now()
  const csv = [
    "Lead ID,Created On,Full Name,Mobile,Lead Source,Status",
    `E1-${importStamp},${isoDaysAgo(3)},Asha (E2E) ${importStamp},900${String(importStamp).slice(-7)},Google,Contacted`,
    `E2-${importStamp},${isoDaysAgo(2)},Ravi (E2E) ${importStamp},901${String(importStamp).slice(-7)},Facebook,Completely Unknown E2E Stage`,
    `E3-${importStamp},${isoDaysAgo(1)},Meera (E2E) ${importStamp},902${String(importStamp).slice(-7)},Instagram,New Enquiry`,
    `E4-${importStamp},31/02/2026,Bad Date (E2E) ${importStamp},903${String(importStamp).slice(-7)},Google,Contacted`,
  ].join("\n")
  await page.setInputFiles("#file", { name: "crm-export.csv", mimeType: "text/csv", buffer: Buffer.from(csv) })
  await expect(page.getByRole("button", { name: "Check the data" })).toBeVisible()
  // Auto-matched columns
  await expect(page.getByRole("combobox", { name: "Column for Candidate name" })).toHaveText(/Full Name/)
  await expect(page.getByRole("combobox", { name: "Column for Current stage" })).toHaveText(/Status/)
  console.log("import map", await page.locator("[role=combobox]").allInnerTexts())
  await page.getByRole("button", { name: "Check the data" }).click()
  console.log("review snapshot", (await page.locator("main").innerText()).slice(-1800))
  const newTab = page.getByRole("tab", { name: /^New \(/ })
  if (await newTab.count()) {
    await newTab.click()
    console.log("new staged rows", await page.locator("table").innerText())
  }

  await expect(page.getByText("Values we do not recognise")).toBeVisible()
  await expect(page.getByText('"Completely Unknown E2E Stage"', { exact: true })).toBeVisible()
  // The stage select uses Base UI. Use keyboard navigation for reliable selection.
  const unknownCard = page.locator("[data-slot=card]").filter({ hasText: "Values we do not recognise" })
  const trigger = unknownCard.locator("[data-slot=select-trigger]").first()
  await trigger.click()
  // Wait for popup to be visible
  await page.locator("[data-slot=select-content]").waitFor({ state: "visible", timeout: 5000 })
  // Navigate using keyboard on the page (not the trigger)
  await page.keyboard.press("ArrowDown") // move to first item (New Enquiry)
  await page.keyboard.press("ArrowDown") // move to second item (Contacted)
  await page.keyboard.press("Enter") // select
  await page.getByRole("button", { name: "Save and check again" }).click()
  // Wait up to 60 s for re-validation to complete; the section disappears once all unknowns are resolved.
  await expect(page.getByText("Values we do not recognise")).toBeHidden({ timeout: 60_000 })

  // 3 new, 1 error (invalid date) – error rows can be downloaded
  const dl = page.getByRole("button", { name: /Download rows with errors/ })
  await expect(dl).toBeVisible()
  await expect(dl).toHaveAttribute("href", /\/api\/imports\/[0-9a-f-]+\/rejected/)
  const rejected = await page.request.get((await dl.getAttribute("href"))!)
  expect(rejected.status()).toBe(200)
  expect(rejected.headers()["content-type"]).toContain("spreadsheetml")
  await page.getByRole("button", { name: "Save to MIS…" }).click()
  await expect(page.getByText("3 new records will be added.")).toBeVisible()
  await page.getByRole("button", { name: "Save to MIS", exact: true }).click()
  await expect(page.getByText("Import saved", { exact: true })).toBeVisible()

  await page.goto("/dashboard/candidates?period=last_12_months")
  await expect(page.getByText(`Asha (E2E) ${importStamp}`)).toBeVisible()
  await page.goto("/dashboard/imports/history")
  const originalFile = page.getByRole("link", { name: "crm-export.csv" })
  await expect(originalFile).toBeVisible()
  const batchUrl = await originalFile.getAttribute("href")
  expect(batchUrl).toMatch(/^\/dashboard\/imports\/[0-9a-f-]+$/)
  await page.goto(batchUrl!)
  const originalLink = page.getByRole("button", { name: "Original file" })
  await expect(originalLink).toBeVisible()
  // BatchRows fires a getPreviewRows server action on mount (useEffect), which opens a PGlite
  // transaction. Wait for it to finish before making the /api/imports/{id}/file request, which
  // also needs a PGlite transaction — concurrent exclusive transactions deadlock on PGlite.
  await expect(page.getByRole("status")).toBeHidden({ timeout: 30_000 })
  const originalUrl = await originalLink.getAttribute("href")
  expect(originalUrl).toMatch(/^\/api\/imports\/[0-9a-f-]+\/file$/)
  const originalResponse = await page.request.get(originalUrl!)
  expect(originalResponse.status(), `original file download: ${(await originalResponse.text()).slice(0, 200)}`).toBe(200)
  expect(originalResponse.headers()["content-disposition"]).toContain("crm-export.csv")
  const originalBody = await originalResponse.body()
  expect(originalBody.byteLength).toBeGreaterThan(0)
  await page.goto("/dashboard?period=last_12_months")
  await expect(page.getByText("Candidate enquiries")).toBeVisible()
  await expect(page.locator("[data-slot=card]").filter({ hasText: "Candidate enquiries" }).getByText("3", { exact: true })).toBeVisible()
})

test("Recruitment CRUD persists and records edits for candidates, employers, HR services and income", async ({ page }) => {
  // Real-PG + next dev compiles routes on first hit; this test covers 3 full CRUD cycles (candidate/employer/HR service).
  test.setTimeout(420_000)
  await ensureAdmin(page)
  const stamp = Date.now()
  const candidate = `CRUD Candidate ${stamp}`
  await page.goto("/dashboard/candidates/new", { waitUntil: "commit" })
  // Controlled fields reset to their initial value if filled before hydration on a cold-compiled page.
  await waitForHydration(page, 'input[name="name"]')
  await page.getByLabel(/Candidate name/).fill(candidate)
  await page.getByRole("combobox", { name: "Lead source" }).click()
  await page.locator('[role="listbox"]:visible').waitFor({ state: "visible" })
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.getByRole("combobox", { name: "Current stage" }).click()
  await page.locator('[role="listbox"]:visible').waitFor({ state: "visible" })
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await page.locator('input[name="phone"]').fill(`90000${String(stamp).slice(-5)}`)
  await page.locator('input[name="email"]').fill(`candidate-${stamp}@example.test`)
  await page.getByRole("button", { name: "Save candidate" }).click()
  await page.waitForURL(/\/candidates\?scope=all&lead=/, { waitUntil: "commit" })
  await expect(page.getByRole("heading", { name: candidate })).toBeVisible()
  await page.getByText("Edit this record").click()
  await page.getByRole("dialog").locator('input[name="name"]').fill(`${candidate} Updated`)
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Record updated.")).toBeVisible()
  await expect(page.getByRole("dialog")).toBeHidden()
  await expect(page.getByRole("button", { name: `${candidate} Updated` })).toBeVisible()

  for (const [type, name] of [
    ["employer", "CRUD Employer"],
    ["hr_service", "CRUD HR Service"],
  ] as const) {
    await page.goto(`/dashboard/leads/new?type=${type}`, { waitUntil: "commit" })
    await waitForHydration(page, 'input[name="name"]')
    const record = `${name} ${stamp}`
    await page.locator('input[name="name"]').fill(record)
    await page.getByRole("combobox").nth(0).click()
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    await page.getByRole("combobox").nth(1).click()
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    if (type === "employer") await page.getByLabel("Positions required").fill("3")
    else await page.getByLabel("Service type").fill("Payroll advisory")
    await page.getByRole("button", { name: "Save record" }).click()
    const path = type === "employer" ? "employers" : "hr-services"
    await page.waitForURL(new RegExp(`/${path}\\?scope=all&lead=`), { waitUntil: "commit" })
    await expect(page.getByRole("heading", { name: record })).toBeVisible()
    await page.getByText("Edit this record").click()
    await page.getByRole("dialog").locator('input[name="name"]').fill(`${record} Updated`)
    await page.getByRole("button", { name: "Save changes" }).click()
    await expect(page.getByText("Record updated.")).toBeVisible()
    await expect(page.getByRole("dialog")).toBeHidden()
    await expect(page.getByRole("button", { name: `${record} Updated` })).toBeVisible()
  }
})

test("Income CRUD persists and exports updated values", async ({ page }) => {
  test.setTimeout(240_000)
  await ensureAdmin(page)
  const date = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const stamp = Date.now()
  const incomeId = `CRUD-INCOME-${stamp}`
  await page.goto("/dashboard/income?period=last_12_months")
  await page.getByRole("button", { name: "Add income record" }).click()
  await page.getByLabel("Record ID").fill(incomeId)
  await page.getByRole("textbox", { name: "Income date" }).fill(date)
  await page.getByLabel("Status").click()
  await page.getByRole("option", { name: /invoiced/i }).click()
  await page.getByLabel("Total amount").fill("2500.00")
  await page.getByRole("textbox", { name: "Invoice date" }).fill(date)
  await page.getByRole("button", { name: "Create record" }).click()
  await expect(page.getByText("Income record created.")).toBeVisible()
  await page.getByRole("button", { name: `Edit income ${incomeId}` }).click()
  await page.getByLabel("Total amount").fill("3500.00")
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Income record updated.")).toBeVisible()
  const incomeXlsx = await page.request.get("/api/exports/income?format=xlsx")
  expect(incomeXlsx.status()).toBe(200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load((await incomeXlsx.body()) as unknown as ArrayBuffer)
  const sheet = workbook.getWorksheet("Income")!
  let persisted = false
  sheet.eachRow((row) => {
    const values = row.values as unknown[]
    if (values.includes(incomeId)) {
      persisted = true
      expect(values).toContain(3500)
    }
  })
  expect(persisted).toBe(true)
})

test("Viewer role: can read and export, cannot import or administer (enforced on the server)", async ({ page }) => {
  test.setTimeout(420_000)
  await ensureAdmin(page)
  const created = await page.request.post("/api/auth/admin/create-user", {
    data: { email: VIEWER.email, password: VIEWER.password, name: "E2E Viewer", role: "viewer" },
    headers: { origin: ORIGIN },
  })
  expect(created.ok()).toBeTruthy()

  // Invite the viewer to the organisation so they can access org-scoped pages (like the dashboard).
  const inviteRes = await page.request.post("/api/organisations/current/invitations", {
    data: { email: VIEWER.email, role: "viewer" },
    headers: { origin: ORIGIN },
  })
  expect(inviteRes.ok()).toBeTruthy()
  const inviteData = (await inviteRes.json()) as { acceptUrl?: string }
  const inviteToken = inviteData.acceptUrl ? new URL(inviteData.acceptUrl).searchParams.get("token") : null
  expect(inviteToken).toBeTruthy()

  await page.request.post("/api/auth/sign-out", { headers: { origin: ORIGIN } })
  await page.context().clearCookies()

  await login(page, VIEWER)
  // Accept the invitation while logged in as viewer.
  const acceptRes = await page.request.post("/api/organisations/invitations/accept", {
    data: { token: inviteToken },
    headers: { origin: ORIGIN },
  })
  expect(acceptRes.ok()).toBeTruthy()

  // Reload to pick up the updated session (activeOrganisationId is now set). The post-login landing redirect can interrupt this goto.
  await expect(async () => {
    await page.goto("/dashboard")
  }).toPass({ timeout: 60_000 })
  await expect(page.getByRole("link", { name: "Weekly MIS" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Excel Imports" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "User Management" })).toHaveCount(0)

  for (const path of ["/dashboard/imports", "/dashboard/admin/users", "/dashboard/admin/settings", "/dashboard/admin/audit"]) {
    await page.goto(path, { waitUntil: "commit" })
    await expect(page).toHaveURL(/\/dashboard\?denied=1/)
  }
  await expect(page.getByText("Your role does not have access to that page.")).toBeVisible()

  const ok = await page.request.get("/api/exports/weekly?format=csv")
  expect(ok.status()).toBe(200)
  expect(await ok.text()).toContain("Total enquiries")
  // Admin API endpoints refuse a viewer even if called directly.
  const denied = await page.request.post("/api/auth/admin/create-user", {
    data: { email: "x@example.com", password: "Whatever-password-1", name: "X", role: "admin" },
    headers: { origin: ORIGIN },
  })
  expect(denied.ok()).toBeFalsy()
  const upload = await page.request.get("/api/imports/00000000-0000-0000-0000-000000000000/file")
  expect(upload.status()).toBe(403)
})

test("AI assistant: floating button, database answers, record and report links", async ({ page, request }) => {
  // Signed-out callers are refused.
  const anon = await request.post("/api/assistant", { data: { messages: [{ role: "user", content: "Find Asha" }] } })
  expect(anon.status()).toBe(401)

  await login(page, VIEWER)
  for (const path of ["/dashboard", "/dashboard/weekly", "/dashboard/income"]) {
    await page.goto(path)
    await expect(page.getByTestId("assistant-button")).toBeVisible()
  }
  await page.goto("/dashboard/weekly")
  const button = page.getByTestId("assistant-button")
  await button.click()
  const panel = page.getByTestId("assistant-panel")
  await expect(panel.getByText("Meptor AI Assistant")).toBeVisible()
  await expect(panel.getByText("Ask anything about your MIS data.")).toBeVisible()
  await expect(panel.getByRole("button", { name: "Open Weekly MIS" })).toBeVisible()

  // Record lookup → card → exact record.
  const input = panel.getByRole("textbox", { name: "Message the Meptor AI Assistant" })
  await input.fill("Find Asha")
  await input.press("Enter")
  const card = panel.locator("[data-slot=card]").filter({ hasText: "Asha (E2E)" })
  await expect(card).toBeVisible()
  await expect(card.getByText("Contacted")).toBeVisible()
  await card.getByRole("link", { name: /View complete candidate record/ }).click()
  await expect(page).toHaveURL(/\/candidates\?lead=[0-9a-f-]{36}$/)
  await expect(page.getByRole("heading", { name: "Asha (E2E)" })).toBeVisible()
  await expect(page.getByRole("dialog").getByText("Stage history")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/\/candidates$/)

  // Conversation is kept; no match is reported clearly; report links open the MIS page.
  await button.click()
  await expect(panel.getByText(/Asha \(E2E\)/).first()).toBeVisible()
  await input.fill("Find Zzyzx Nobody")
  await input.press("Enter")
  await expect(panel.getByText("I couldn't find a matching record in the available MIS data.")).toBeVisible()
  await input.fill("Show me the weekly MIS report")
  await input.press("Enter")
  const weeklyLink = panel.getByRole("link", { name: /Open Weekly MIS/ })
  await expect(weeklyLink).toBeVisible()
  await weeklyLink.click()
  await expect(page).toHaveURL(/\/weekly\?week=\d{4}-\d{2}-\d{2}$/)

  // New conversation clears the chat.
  await button.click()
  await panel.getByRole("button", { name: "New conversation" }).click()
  await expect(panel.getByRole("button", { name: "Open Weekly MIS" })).toBeVisible()

  // Greetings get a conversational reply – no record search, no "no matching record".
  await input.fill("Hi")
  await input.press("Enter")
  await expect(panel.getByText(/^Hello! I'm the Meptor AI Assistant/)).toBeVisible()
  await expect(panel.getByText(/couldn't find/)).toHaveCount(0)
  await expect(panel.locator("[data-slot=card]")).toHaveCount(0)
  await panel.getByRole("button", { name: "New conversation" }).click()
  await button.click()
  await expect(panel).toBeHidden()
})

test("AI assistant on a phone: full-screen sheet, input reachable, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, VIEWER)
  await page.goto("/dashboard/candidates")
  await page.waitForLoadState("networkidle")
  const assistantButton = page.getByTestId("assistant-button")
  await expect(assistantButton).toBeVisible()
  await assistantButton.click()
  const sheet = page.getByRole("dialog", { name: "Meptor AI Assistant" })
  await expect(sheet).toBeVisible()
  const input = sheet.getByRole("textbox", { name: "Message the Meptor AI Assistant" })
  await expect(input).toBeInViewport()
  await input.fill("Find Meera")
  await input.press("Enter")
  await expect(sheet.locator("[data-slot=card]").filter({ hasText: "Meera (E2E)" })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await sheet.getByRole("button", { name: "Close assistant" }).click()
  await expect(sheet).toBeHidden()
})

test("Business Development: no-response closure, duplicate gate, edit history, itemised quote, work order, invoice, partial payment, later allocation", async ({
  page,
}) => {
  // One long serial journey (companies -> enquiries -> quotation -> work order -> invoice -> payments -> balances); on the dev server every
  // route compiles on first visit, so it needs more than the 180 s default. The assertions are unchanged.
  test.setTimeout(600_000)
  await login(page, ADMIN)
  const kochiDate = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const idFromUrl = () => new URL(page.url()).pathname.split("/").at(-1)!

  await page.goto("/dashboard/companies")
  await expect(page.getByLabel("Company name")).toBeVisible()
  await page.getByLabel("Company name").fill("DEMO BD No Response (E2E)")
  await page.getByLabel("Contact person").fill("Fictional Contact")
  await page.getByLabel("Email").fill("bd-noresponse@example.com")
  await page.getByRole("button", { name: "Create company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}\?saved=created$/)
  const noResponseCompany = idFromUrl()
  await page.locator('textarea[name="description"]').filter({ visible: true }).first().fill("Fictional HR compliance enquiry")
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}\?saved=created$/)
  for (let i = 0; i < 3; i++) {
    await page.getByRole("combobox", { name: "Outcome" }).click()
    await page.getByRole("option", { name: "No Response" }).click({ force: true })
    await page.getByRole("button", { name: "Save follow-up" }).click()
    await expect(page.getByRole("row").filter({ hasText: "No Response" })).toHaveCount(i + 1)
    await expect(page.getByText(i === 2 ? "Closed - No Response" : "Follow-up Required").first()).toBeVisible()
  }

  // Duplicate gate: the same e-mail is flagged, the form keeps its values, and creation needs explicit confirmation.
  await page.goto("/dashboard/companies")
  await expect(page.getByLabel("Company name")).toBeVisible()
  await page.getByLabel("Company name").fill("DEMO BD No Response Copy (E2E)")
  await page.getByLabel("Email").fill("bd-noresponse@example.com")
  await page.getByRole("button", { name: "Create company" }).click()
  await expect(page.getByText("Possible duplicate company")).toBeVisible()
  await expect(page.getByLabel("Company name")).toHaveValue("DEMO BD No Response Copy (E2E)")
  await page.goto("/dashboard/companies?q=No+Response+Copy")
  await expect(page.getByText("No companies found.")).toBeVisible()

  await page.goto("/dashboard/companies")
  await page.waitForLoadState("networkidle")
  await page.getByLabel("Company name").fill("DEMO BD Payment Workflow (E2E)")
  await page.getByLabel("Contact person").fill("Fictional Finance Contact")
  await page.getByLabel("Email").fill("bd-payment@example.com")
  await page.getByRole("button", { name: "Create company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}\?saved=created$/)
  const paymentCompany = idFromUrl()
  // Edit the company: the change is saved and shown in its history.
  await page.getByText("Edit company information").click()
  await page.locator('input[name="industry"]').filter({ visible: true }).fill("Manufacturing")
  await page.getByRole("button", { name: "Save company" }).click()
  await expect(page.getByText("Changes saved and recorded in the history.")).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: "Manufacturing" })).toBeVisible()

  await page.locator('textarea[name="description"]').filter({ visible: true }).first().fill("Fictional payroll implementation enquiry")
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}\?saved=created$/)
  const enquiryId = idFromUrl()
  await page.getByRole("combobox", { name: "Outcome" }).click()
  await page.getByRole("option", { name: "Interested", exact: true }).click()
  await page.getByRole("button", { name: "Save follow-up" }).click()
  await expect(page.getByText("Follow-up recorded.")).toBeVisible()

  // Itemised quotation: 2 × 2,500.00 + 1 × 5,000.00 = 10,000.00
  await page.getByLabel("Item 1 description").fill("Payroll setup")
  await page.getByLabel("Item 1 quantity").fill("2")
  await page.getByLabel("Item 1 unit price").fill("2500")
  await page.getByRole("button", { name: "+ Add item" }).click()
  await page.getByLabel("Item 2 description").fill("Training day")
  await page.getByLabel("Item 2 unit price").fill("5000.00")
  await expect(page.getByTestId("quote-grand-total")).toHaveText("₹10,000.00")
  await page.getByRole("button", { name: "Save draft quotation" }).click()
  await page.waitForURL(/\/quotations\/[0-9a-f-]{36}\?saved=created$/)
  await expect(page.getByRole("row").filter({ hasText: "Training day" })).toBeVisible()
  await page.getByRole("button", { name: "Mark as sent" }).click()
  await confirmPopup(page)
  await expect(page.getByText("Quotation marked as sent.")).toBeVisible()
  await page.getByRole("button", { name: "Accept and create work order" }).click()
  await confirmPopup(page)
  await page.waitForURL(/\/work\/[0-9a-f-]{36}\?saved=created$/)
  const workId = idFromUrl()
  await expect(page.getByText("₹10,000.00").first()).toBeVisible()

  await page.getByLabel("Set status").click()
  await page.getByRole("option", { name: "In Progress", exact: true }).click()
  await page.getByRole("button", { name: "Save status" }).click()
  await expect(page.getByText("Work status saved.")).toBeVisible()
  await page.getByLabel("Progress note").fill("Kick-off meeting held")
  await page.getByRole("button", { name: "Add note" }).click()
  await expect(page.getByRole("cell", { name: "Kick-off meeting held" })).toBeVisible()
  const invoiceNumber = `E2E-BD-${Date.now()}`
  await page.getByLabel("Invoice number").fill(invoiceNumber)
  await page.locator('input[name="amount"]').filter({ visible: true }).fill("5000")
  await page.getByRole("button", { name: "Issue invoice" }).click()
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}\?saved=created$/)
  const invoiceId = idFromUrl()
  await expect(page.getByTestId("invoice-outstanding")).toHaveText("₹5,000.00")

  // Payment of 1,000.00: 500.00 allocated now (partial), the remaining 500.00 allocated later from the register.
  await page.goto(`/dashboard/payments/new?company=${paymentCompany}`)
  await page.getByRole("textbox", { name: "Payment received date" }).fill(kochiDate)
  await page.locator('input[name="amount"]').fill("1000.00")
  await page.getByLabel("Reference").fill("DEMO-BD-E2E-REF")
  await page.getByRole("combobox", { name: "Invoice 1" }).click()
  await page.getByRole("option", { name: new RegExp(invoiceNumber) }).click()
  await page.locator('input[name="allocationAmount"]').first().fill("500.00")
  await page.getByRole("button", { name: "Record payment" }).click()
  await page.waitForURL(/\/payments\?saved=recorded$/)
  let payRow = page.getByRole("row").filter({ hasText: "DEMO-BD-E2E-REF" })
  await expect(payRow).toContainText("Partially applied")
  let balance = await (await page.request.get(`/api/business-development/invoices/${invoiceId}/balance`)).json()
  expect(balance.outstandingMinor).toBe(450000)
  // Split the agreed amount over two invoices; one is partly paid and the other is unpaid.
  await page.goto(`/dashboard/work/${workId}`)
  const secondInvoiceNumber = `${invoiceNumber}-2`
  await page.getByLabel("Invoice number").fill(secondInvoiceNumber)
  await page.locator('input[name="amount"]').filter({ visible: true }).fill("5000")
  await page.getByRole("button", { name: "Issue invoice" }).click()
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}\?saved=created$/)
  const secondInvoiceId = idFromUrl()
  await expect(page.getByTestId("invoice-outstanding")).toHaveText("₹5,000.00")
  await page.goto("/dashboard/payments")
  await page.waitForLoadState("networkidle")
  payRow = page.getByRole("row").filter({ hasText: "DEMO-BD-E2E-REF" })
  await payRow.getByRole("combobox", { name: "Allocate to invoice" }).click()
  await page.getByRole("option", { name: new RegExp(`${invoiceNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\? due`) }).click()
  await payRow.getByLabel("Amount").fill("500.00")
  await payRow.getByRole("button", { name: "Allocate" }).click()
  await page.waitForURL(/\/payments\?saved=allocated$/)
  await expect(page.getByRole("row").filter({ hasText: "DEMO-BD-E2E-REF" })).toContainText("Applied")
  balance = await (await page.request.get(`/api/business-development/invoices/${invoiceId}/balance`)).json()
  expect(balance.outstandingMinor).toBe(400000)
  await page.goto(`/dashboard/invoices/${invoiceId}`)
  await expect(page.getByTestId("invoice-outstanding")).toHaveText("₹4,000.00")
  await page.goto("/dashboard/invoices?status=Partially+paid")
  await expect(page.getByRole("row").filter({ hasText: invoiceNumber })).toContainText("₹4,000.00")
  // Over-allocation is refused with a clear message (no allocation is written).
  await page.goto(`/dashboard/payments/new?company=${paymentCompany}`)
  await page.waitForLoadState("networkidle")
  await page.locator('input[name="amount"]').fill("100.00")
  await page.getByRole("combobox", { name: "Invoice 1" }).click()
  await page.getByRole("option", { name: new RegExp(`${invoiceNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ·`) }).click()
  await page.locator('input[name="allocationAmount"]').first().fill("200.00")
  await page.getByRole("button", { name: "Record payment" }).click()
  await expect(page.getByText("Allocations exceed the payment amount.")).toBeVisible()
  balance = await (await page.request.get(`/api/business-development/invoices/${invoiceId}/balance`)).json()
  expect(balance.outstandingMinor).toBe(400000)
  // Open the actual Excel workbook and reconcile invoice references, dates, payments, balances and totals.
  const xlsx = await page.request.get("/api/exports/bd-balances?format=xlsx")
  expect(xlsx.status()).toBe(200)
  expect(xlsx.headers()["content-disposition"]).toMatch(/Meptor BD balances \d{4}-\d{2}-\d{2}\.xlsx/)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load((await xlsx.body()) as unknown as ArrayBuffer)
  expect(wb.worksheets.map((w) => w.name)).toEqual(["Invoice balances", "Payments"])
  const inv = wb.getWorksheet("Invoice balances")!
  const found = new Map<string, unknown[]>()
  inv.eachRow((row) => {
    const values = row.values as unknown[]
    if (values.includes(invoiceNumber) || values.includes(secondInvoiceNumber))
      found.set(String(values.find((v) => v === invoiceNumber || v === secondInvoiceNumber)), values)
  })
  expect(found.size).toBe(2)
  const first = found.get(invoiceNumber)!
  const second = found.get(secondInvoiceNumber)!
  expect(first).toContain(workbookDate(kochiDate))
  expect(first).toContain(5000)
  expect(first).toContain(1000)
  expect(first).toContain(4000)
  expect(first).toContain("Partially paid")
  expect(second).toContain(workbookDate(kochiDate))
  expect(second).toContain(5000)
  expect(second).toContain(0)
  expect(second).toContain(5000)
  expect(second).toContain("Outstanding")
  let invoiceTotals: unknown[] = []
  inv.eachRow((row) => {
    const values = row.values as unknown[]
    if (values.includes("TOTAL (INR)")) invoiceTotals = values
  })
  expect(invoiceTotals).toContain(10000)
  expect(invoiceTotals).toContain(1000)
  expect(invoiceTotals).toContain(9000)
  const paymentSheet = wb.getWorksheet("Payments")!
  let paymentFound = false
  paymentSheet.eachRow((row) => {
    const values = row.values as unknown[]
    if (values.includes("DEMO-BD-E2E-REF")) {
      paymentFound = true
      expect(values).toContain(workbookDate(kochiDate))
      expect(values).toContain(1000)
      expect(values).toContain(0)
    }
  })
  expect(paymentFound).toBe(true)
  let paymentTotals: unknown[] = []
  paymentSheet.eachRow((row) => {
    const values = row.values as unknown[]
    if (values.includes("TOTAL (INR)")) paymentTotals = values
  })
  expect(paymentTotals).toContain(1000)
  expect(paymentTotals).toContain(1000)
  expect(paymentTotals).toContain(0)
  expect(secondInvoiceId).toMatch(/[0-9a-f-]{36}/)
  expect(noResponseCompany).toMatch(/[0-9a-f-]{36}/)
  expect(enquiryId).toMatch(/[0-9a-f-]{36}/)
})

test("Business Development Viewer is read-only on the server", async ({ page }) => {
  await login(page, VIEWER)
  await page.goto("/dashboard/business-development")
  await expect(page.getByRole("heading", { name: "Business Development" })).toBeVisible()
  const response = await page.request.post("/api/business-development/companies", {
    data: { name: "SHOULD NOT EXIST (E2E)", email: "blocked@example.com" },
    headers: { origin: ORIGIN },
  })
  expect(response.status()).toBe(403)
})

test("Dashboard (ui-sdk): section tabs, role-filtered Go to menu, definitions dialog and metric tooltips", async ({ page }, testInfo) => {
  await login(page, ADMIN)
  await page.goto("/dashboard?period=last_12_months")
  await expect(page.getByRole("heading", { name: "Enquiries", exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Results and income" })).toBeVisible()

  const tabs = page.getByRole("tablist", { name: "Dashboard sections" })
  await expect(tabs.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true")
  // The selected tab must be visibly filled with --primary (#26565d), not only flagged for assistive tech.
  await expect(tabs.getByRole("tab", { name: "Overview" })).toHaveCSS("background-color", "rgb(38, 86, 93)")
  await expect(tabs.getByRole("tab", { name: "Sources" })).not.toHaveCSS("background-color", "rgb(38, 86, 93)")
  await expect(page.getByRole("region", { name: "This period at a glance" })).toBeVisible()
  await expect(page.getByText("Enquiry trend", { exact: true })).toBeVisible()
  const trendView = page.getByRole("group", { name: "Enquiry trend view" })
  await expect(trendView.getByRole("button", { name: "By source" })).toHaveAttribute("aria-pressed", "true")
  await trendView.getByRole("button", { name: "vs previous" }).click()
  await expect(trendView.getByRole("button", { name: "vs previous" })).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByText("All enquiries this period against the same point of the previous period")).toBeVisible()
  for (const [tab, title] of [
    ["Sources", "Conversions by source"],
    ["Pipeline", "Candidate stage performance"],
    ["Income", "Income by currency"],
  ] as const) {
    await tabs.getByRole("tab", { name: tab }).click()
    await expect(tabs.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true")
    await expect(page.getByRole("tabpanel", { name: tab }).getByText(title)).toBeVisible()
  }
  await tabs.getByRole("tab", { name: "Income" }).press("ArrowLeft")
  await expect(tabs.getByRole("tab", { name: "Pipeline" })).toBeFocused()

  await page.getByRole("button", { name: "About Candidate enquiries" }).click()
  await expect(page.getByRole("tooltip").getByText("Candidate leads whose enquiry date falls in the period.")).toBeVisible()
  await page.keyboard.press("Escape")

  await page.getByRole("button", { name: "How these figures are calculated" }).click()
  const dialog = page.getByRole("dialog", { name: "How these figures are calculated" })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText("Overall conversion rate")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await page.goto("/dashboard?period=last_12_months")
    await expect(page.getByRole("tablist", { name: "Dashboard sections" })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `dashboard overflows by ${overflow}px at ${viewport.width}px`).toBeLessThanOrEqual(1)
    await page.screenshot({ path: testInfo.outputPath(`dashboard-${viewport.width}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  await page.getByRole("button", { name: "Go to" }).click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem", { name: "Excel imports" })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("dashboard-menu.png") })
  await menu.getByRole("menuitem", { name: "Weekly MIS" }).click()
  await page.waitForURL(/\/weekly/)

  await page.context().clearCookies()
  await login(page, VIEWER)
  await page.goto("/dashboard")
  await page.getByRole("button", { name: "Go to" }).click()
  await expect(page.getByRole("menu").getByRole("menuitem", { name: "Weekly MIS" })).toBeVisible()
  await expect(page.getByRole("menu").getByRole("menuitem", { name: "Excel imports" })).toHaveCount(0)
})

test("slow navigation shows the global loading indicator, then hides it", async ({ page }) => {
  await login(page, ADMIN)
  // Slow every RSC request (prefetch and navigation) *before* the page loads, so /weekly cannot be
  // prefetched in time and the click has to wait longer than the indicator's show delay.
  // Prefetches are refused outright: since the page skeletons, a prefetched route commits instantly and the
  // skeleton (not this indicator) is the feedback, so the click must hit an uncached, slow navigation.
  await page.route("**/*", async (route) => {
    const headers = route.request().headers()
    const url = new URL(route.request().url())
    if (headers["next-router-prefetch"] || headers["next-router-segment-prefetch"]) return route.abort().catch(() => {})
    if (url.pathname === "/dashboard/weekly" && (headers["rsc"] === "1" || headers["next-router-state-tree"] !== undefined)) {
      await new Promise((r) => setTimeout(r, 4_000))
    }
    await route.continue().catch(() => {})
  })
  await page.goto("/dashboard")
  // Click only after hydration: an early click is a full document load, which the in-app indicator never sees.
  await page.waitForLoadState("networkidle")
  await waitForHydration(page, '[data-slot="sidebar"] a[href="/dashboard/weekly"]')
  const indicator = page.locator('[data-slot="navigation-progress"]')
  await expect(indicator.getByRole("status")).toHaveCount(0)
  await page.locator('[data-slot="sidebar"] a[href="/dashboard/weekly"]').first().click()
  await expect(indicator.getByRole("status")).toHaveText("Loading…")
  await expect(indicator).toHaveAttribute("data-visible", "true")
  await page.waitForURL("**/weekly")
  await expect(indicator.getByRole("status")).toHaveCount(0)
  await expect(indicator).not.toHaveAttribute("data-visible")
  await page.unroute("**/*")
})

test("authenticated application routes fit desktop, tablet and mobile viewports", async ({ page }) => {
  test.setTimeout(600_000)
  await login(page, ADMIN)
  const routes = [
    "/",
    "/dashboard/weekly",
    "/dashboard/monthly",
    "/dashboard/candidates",
    "/dashboard/candidates/new",
    "/dashboard/employers",
    "/dashboard/leads/new?type=employer",
    "/dashboard/hr-services",
    "/dashboard/leads/new?type=hr_service",
    "/dashboard/income",
    "/dashboard/imports",
    "/dashboard/imports/history",
    "/dashboard/reports",
    "/dashboard/business-development",
    "/dashboard/companies",
    "/dashboard/enquiries",
    "/dashboard/quotations",
    "/dashboard/work",
    "/dashboard/invoices",
    "/dashboard/payments",
    "/dashboard/payments/new",
    "/dashboard/admin/settings",
    "/dashboard/admin/users",
    "/dashboard/admin/audit",
    "/dashboard/account/security",
  ]
  const dynamicRoutes: string[] = []
  for (const [list, selector] of [
    ["/dashboard/companies", 'a[href^="/dashboard/companies/"]'],
    ["/dashboard/enquiries", 'a[href^="/dashboard/enquiries/"]'],
    ["/dashboard/quotations", 'a[href^="/dashboard/quotations/"]'],
    ["/dashboard/work", 'a[href^="/dashboard/work/"]'],
    ["/dashboard/invoices", 'a[href^="/dashboard/invoices/"]'],
    ["/dashboard/imports/history", 'a[href^="/dashboard/imports/"]'],
  ] as const) {
    await page.goto(list, { waitUntil: "domcontentloaded", timeout: 45_000 })
    const href = await page
      .locator(selector)
      .first()
      .getAttribute("href")
      .catch(() => null)
    if (href) dynamicRoutes.push(href)
  }
  const allRoutes = [...new Set([...routes, ...dynamicRoutes])]
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    for (const route of allRoutes) {
      await page.goto(route, { waitUntil: "domcontentloaded", timeout: 45_000 })
      await expect(page.locator("body"), `${route} at ${viewport.width}px`).not.toContainText("Internal Server Error")
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow, `${route} overflows by ${overflow}px at ${viewport.width}px`).toBeLessThanOrEqual(1)
    }
  }
})
