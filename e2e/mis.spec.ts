import { expect, test, type Page } from "@playwright/test"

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

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login")
  await page.fill("#email", who.email)
  await page.fill("#password", who.password)
  await page.click("button[type=submit]")
  await page.waitForURL((u) => !u.pathname.startsWith("/login"))
}

test("signed-out visitors are sent to sign in; APIs refuse", async ({ page, request }) => {
  await page.goto("/weekly")
  await expect(page).toHaveURL(/\/login\?next=%2Fweekly/)
  const r = await request.get("/api/template")
  expect(r.status()).toBe(401)
  const e = await request.get("/api/exports/weekly")
  expect(e.status()).toBe(401)
})

test("one-time setup creates the first administrator, then locks itself", async ({ page }) => {
  await page.goto("/setup")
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

test("empty database shows a helpful empty state", async ({ page }) => {
  await login(page, ADMIN)
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()
  await expect(page.getByText("No data yet")).toBeVisible()
  await expect(page.getByRole("button", { name: "Upload an Excel file" })).toBeVisible()
})

test("Excel/CSV import: upload, map columns, map an unknown stage, review, confirm", async ({ page }) => {
  await login(page, ADMIN)
  await page.goto("/imports")
  await expect(page.getByText("Upload your Excel file", { exact: true })).toBeVisible()
  const csv = [
    "Lead ID,Created On,Full Name,Mobile,Lead Source,Status",
    `E1,${isoDaysAgo(3)},Asha (E2E),9000000001,Google,Contacted`,
    `E2,${isoDaysAgo(2)},Ravi (E2E),9000000002,Facebook,Waiting room`,
    `E3,${isoDaysAgo(1)},Meera (E2E),9000000003,Instagram,New Enquiry`,
    `E4,31/02/2026,Bad Date (E2E),9000000004,Google,Contacted`,
  ].join("\n")
  await page.setInputFiles("#file", { name: "crm-export.csv", mimeType: "text/csv", buffer: Buffer.from(csv) })
  await expect(page.getByRole("button", { name: "Check the data" })).toBeVisible()
  // Auto-matched columns
  await expect(page.getByRole("combobox", { name: "Column for Candidate name" })).toHaveText(/Full Name/)
  await page.getByRole("button", { name: "Check the data" }).click()

  await expect(page.getByText("Values we do not recognise")).toBeVisible()
  await expect(page.getByText('"Waiting room"', { exact: true })).toBeVisible()
  await page.getByRole("combobox").filter({ hasText: "Choose our stage" }).click()
  await page.getByRole("option", { name: "Contacted" }).click()
  await page.getByRole("button", { name: "Save and check again" }).click()
  await expect(page.getByText("Values we do not recognise")).toBeHidden()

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

  await page.goto("/candidates?period=last_12_months")
  await expect(page.getByText("Asha (E2E)")).toBeVisible()
  await page.goto("/imports/history")
  await expect(page.getByRole("link", { name: "crm-export.csv" })).toBeVisible()
  await page.goto("/?period=last_12_months")
  await expect(page.getByText("Candidate enquiries")).toBeVisible()
  await expect(page.locator("[data-slot=card]").filter({ hasText: "Candidate enquiries" }).getByText("3", { exact: true })).toBeVisible()
})

test("Viewer role: can read and export, cannot import or administer (enforced on the server)", async ({ page }) => {
  await login(page, ADMIN)
  const created = await page.request.post("/api/auth/admin/create-user", {
    data: { email: VIEWER.email, password: VIEWER.password, name: "E2E Viewer", role: "viewer" },
    headers: { origin: ORIGIN },
  })
  expect(created.ok()).toBeTruthy()
  await page.request.post("/api/auth/sign-out", { headers: { origin: ORIGIN } })
  await page.context().clearCookies()

  await login(page, VIEWER)
  await expect(page.getByRole("link", { name: "Weekly MIS" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Excel Imports" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "User Management" })).toHaveCount(0)

  for (const path of ["/imports", "/admin/users", "/admin/settings", "/admin/audit"]) {
    await page.goto(path)
    await expect(page).toHaveURL(/\/\?denied=1/)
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
  for (const path of ["/", "/weekly", "/income"]) {
    await page.goto(path)
    await expect(page.getByTestId("assistant-button")).toBeVisible()
  }
  await page.goto("/weekly")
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
  await expect(page.getByRole("dialog").getByText("Asha (E2E)", { exact: true })).toBeVisible()
  await expect(page.getByRole("dialog").getByText("Stage history")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/\/candidates$/)

  // Conversation is kept; no match is reported clearly; report links open the MIS page.
  await button.click()
  await expect(panel.getByText("Asha (E2E)", { exact: true })).toBeVisible()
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
  await page.goto("/candidates")
  await page.getByTestId("assistant-button").click()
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

test("Business Development: no-response closure and quote-to-partial-payment balance", async ({ page }) => {
  await login(page, ADMIN)
  const kochiDate = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

  await page.goto("/companies")
  await page.getByLabel("Company name").fill("DEMO BD No Response (E2E)")
  await page.getByLabel("Contact person").fill("Fictional Contact")
  await page.getByLabel("Email").fill("bd-noresponse@example.com")
  await page.getByRole("button", { name: "Create company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}$/)
  const noResponseCompany = page.url().split("/").at(-1)!
  await page.locator('textarea[name="description"]').fill("Fictional HR compliance enquiry")
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}$/)
  const noResponseEnquiry = page.url().split("/").at(-1)!
  for (let i = 0; i < 3; i++) {
    await page.getByLabel("Outcome").selectOption({ label: "No Response" })
    await page.getByRole("button", { name: "Save follow-up" }).click()
    await expect(page.getByText(i === 2 ? "Closed - No Response" : "Follow-up Required").first()).toBeVisible()
  }

  await page.goto("/companies")
  await page.getByLabel("Company name").fill("DEMO BD Payment Workflow (E2E)")
  await page.getByLabel("Contact person").fill("Fictional Finance Contact")
  await page.getByLabel("Email").fill("bd-payment@example.com")
  await page.getByRole("button", { name: "Create company" }).click()
  await page.waitForURL(/\/companies\/[0-9a-f-]{36}$/)
  const paymentCompany = page.url().split("/").at(-1)!
  await page.locator('textarea[name="description"]').fill("Fictional payroll implementation enquiry")
  await page.getByRole("button", { name: "Create enquiry" }).click()
  await page.waitForURL(/\/enquiries\/[0-9a-f-]{36}$/)
  const enquiryId = page.url().split("/").at(-1)!
  await page.getByLabel("Outcome").selectOption({ label: "Interested" })
  await page.getByRole("button", { name: "Save follow-up" }).click()
  await page.getByLabel("Amount").fill("5000.00")
  await page.getByRole("button", { name: "Save draft quotation" }).click()
  await expect(page).toHaveURL(/\/quotations$/)
  page.on("dialog", (dialog) => dialog.accept())
  await page.getByRole("button", { name: "Sent" }).click()
  await page.getByRole("button", { name: "Accepted" }).click()
  await page.goto("/work")
  await expect(page.getByRole("link", { name: /WO-/ })).toBeVisible()
  await page.goto("/invoices")
  await expect(page.getByText("No invoices yet.")).toBeVisible()

  await page.goto("/work")
  await page.getByRole("link", { name: /WO-/ }).click()
  await page.locator('select[name="status"]').selectOption("In Progress")
  await page.getByRole("button", { name: "Save status" }).click()
  await page.locator('select[name="status"]').selectOption("Completed")
  await page.locator('input[name="actualEndDate"]').fill(kochiDate)
  await page.getByRole("button", { name: "Save status" }).click()
  const invoiceNumber = `E2E-BD-${Date.now()}`
  await page.getByLabel("Invoice number").fill(invoiceNumber)
  await page.locator('input[name="invoiceDate"]').fill(kochiDate)
  await page.locator('input[name="dueDate"]').fill(kochiDate)
  await page.getByRole("button", { name: "Issue invoice" }).click()
  await expect(page).toHaveURL(/\/invoices$/)

  await page.goto(`/payments/new?company=${paymentCompany}`)
  await page.getByLabel("Payment received date").fill(kochiDate)
  await page.getByLabel("Amount", { exact: true }).fill("1000.00")
  await page.getByLabel("Reference").fill("DEMO-BD-E2E-REF")
  const invoiceSelect = page.locator('select[name="invoiceId"]').first()
  const invoiceId = await invoiceSelect.locator("option").nth(1).getAttribute("value")
  expect(invoiceId).toBeTruthy()
  await invoiceSelect.selectOption(invoiceId!)
  await page.locator('input[name="allocationAmount"]').first().fill("500.00")
  await page.getByRole("button", { name: "Record payment" }).click()
  await expect(page).toHaveURL(/\/invoices\?payment=/)
  const invoiceRow = page.getByRole("row").filter({ hasText: invoiceNumber })
  await expect(invoiceRow).toContainText("₹4,500.00")
  const balanceResponse = await page.request.get(`/api/business-development/invoices/${invoiceId}/balance`)
  expect(balanceResponse.ok()).toBeTruthy()
  expect((await balanceResponse.json()).outstandingMinor).toBe(450000)
  await expect(page.getByText("Unapplied payments")).toBeVisible()
  expect(noResponseEnquiry).toMatch(/[0-9a-f-]{36}/)
  expect(noResponseCompany).toMatch(/[0-9a-f-]{36}/)
  expect(enquiryId).toMatch(/[0-9a-f-]{36}/)
})

test("Business Development Viewer is read-only on the server", async ({ page }) => {
  await login(page, VIEWER)
  await page.goto("/business-development")
  await expect(page.getByRole("heading", { name: "Business Development" })).toBeVisible()
  const response = await page.request.post("/api/business-development/companies", {
    data: { name: "SHOULD NOT EXIST (E2E)", email: "blocked@example.com" },
    headers: { origin: ORIGIN },
  })
  expect(response.status()).toBe(403)
})
