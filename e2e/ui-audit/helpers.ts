import type { Page } from "@playwright/test"

export const PASSWORD = "AuditPass1234!"

export const ROLES = [
  { role: "admin", email: "audit-admin@meptor.local" },
  { role: "manager", email: "audit-manager@meptor.local" },
  { role: "employee", email: "audit-employee@meptor.local" },
  { role: "viewer", email: "audit-viewer@meptor.local" },
] as const

export const APP_PAGES = [
  "/",
  "/account/security",
  "/admin/archived",
  "/admin/audit",
  "/admin/backups",
  "/admin/settings",
  "/admin/users",
  "/business-development",
  "/business-development/settings",
  "/candidates",
  "/candidates/new",
  "/companies",
  "/employers",
  "/enquiries",
  "/follow-ups",
  "/google-ads",
  "/hr-services",
  "/imports",
  "/imports/history",
  "/income",
  "/invoices",
  "/leads/new",
  "/meta-ads",
  "/monthly",
  "/payments",
  "/payments/new",
  "/quotations",
  "/reports",
  "/weekly",
  "/work",
] as const

export async function loginAs(page: Page, email: string) {
  await page.goto("/login", { waitUntil: "domcontentloaded" })
  await page.locator('input[type="email"], input[name="email"]').fill(email)
  await page.locator('input[type="password"], input[name="password"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 20_000 })
}

export function isExtensionNoise(msg: string): boolean {
  return (
    msg.includes("chrome-extension://") ||
    msg.includes("moz-extension://") ||
    msg.includes("extension://") ||
    msg.includes("ResizeObserver loop")
  )
}

export async function checkLayoutOverflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement
    const overflowX = doc.scrollWidth > window.innerWidth
    const clipped: string[] = []
    const els = document.querySelectorAll("button, a, h1, h2, h3, td, th")
    for (const el of els) {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.right > window.innerWidth + 2) {
        clipped.push(`${el.tagName.toLowerCase()}:${(el.textContent || "").trim().slice(0, 30)}`)
        if (clipped.length >= 10) break
      }
    }
    return { overflowX, scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, clipped }
  })
}
