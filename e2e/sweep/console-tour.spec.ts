import { test } from "@playwright/test"
import { signInAsFirstAdmin } from "../first-admin"

// Visits dashboard pages and prints every console error/warning, page error and failed request.
const PATHS = [
  "/dashboard",
  "/dashboard/candidates",
  "/dashboard/candidates/new",
  "/dashboard/leads",
  "/dashboard/leads/new?type=employer",
  "/dashboard/enquiries",
  "/dashboard/quotations",
  "/dashboard/invoices",
  "/dashboard/payments",
  "/dashboard/weekly",
  "/dashboard/monthly",
]

test("console tour", async ({ page }) => {
  test.setTimeout(600_000)
  const log: string[] = []
  let current = ""
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type())) log.push(`[${current}] console.${m.type()}: ${m.text().slice(0, 400)}`)
  })
  page.on("pageerror", (e) => log.push(`[${current}] pageerror: ${e.message.slice(0, 400)}`))
  page.on("response", (r) => {
    if (r.status() >= 400) log.push(`[${current}] HTTP ${r.status()} ${r.request().method()} ${r.url().slice(0, 160)}`)
  })
  await signInAsFirstAdmin(page)
  for (const p of PATHS) {
    current = p
    const res = await page.goto(p, { waitUntil: "load", timeout: 120_000 }).catch((e) => {
      log.push(`[${p}] goto failed: ${e.message}`)
      return null
    })
    await page.waitForTimeout(1500)
    log.push(`[${p}] -> ${res?.status()} ${page.url().replace(/^https?:\/\/[^/]+/, "")}`)
  }
  console.log("\n===== CONSOLE TOUR =====\n" + log.join("\n") + "\n===== END =====")
})
