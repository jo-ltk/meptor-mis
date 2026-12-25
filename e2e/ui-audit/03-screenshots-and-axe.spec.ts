import fs from "node:fs"
import path from "node:path"
import AxeBuilder from "@axe-core/playwright"
import { test } from "@playwright/test"
import { APP_PAGES, checkLayoutOverflow, loginAs } from "./helpers"

const SCREENSHOT_ROOT = path.resolve(process.cwd(), "test-results", "ui-audit")

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "mobile", width: 390, height: 844 },
] as const

const THEMES = ["light", "dark"] as const

test.describe("5. Screenshots & Layout & 6. Axe Accessibility", () => {
  test("Capture screenshots (390x844 & 1440x900, light & dark) and run axe-core", async ({ page }) => {
    fs.mkdirSync(SCREENSHOT_ROOT, { recursive: true })
    await loginAs(page, "audit-admin@meptor.local")

    const axeFindings: Array<{ path: string; violations: Array<{ id: string; impact: string; nodes: number; help: string }> }> = []
    const layoutFindings: Array<{ path: string; viewport: string; theme: string; overflowX: boolean; clipped: string[] }> = []

    for (const appPath of APP_PAGES) {
      const slug = appPath === "/" ? "home" : appPath.replace(/^\//, "").replace(/\//g, "_")

      // Run axe-core once per page at desktop light
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.emulateMedia({ colorScheme: "light" })
      await page.goto(appPath, { waitUntil: "domcontentloaded" })
      await page.waitForTimeout(800)

      const axeResults = await new AxeBuilder({ page }).analyze()
      const seriousOrCritical = axeResults.violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => ({ id: v.id, impact: v.impact ?? "unknown", nodes: v.nodes.length, help: v.help }))

      if (seriousOrCritical.length > 0) {
        axeFindings.push({ path: appPath, violations: seriousOrCritical })
      }

      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height })
        for (const theme of THEMES) {
          await page.emulateMedia({ colorScheme: theme })
          await page.evaluate((t) => {
            document.documentElement.classList.toggle("dark", t === "dark")
          }, theme)
          await page.waitForTimeout(200)

          const outPath = path.join(SCREENSHOT_ROOT, `${slug}__${vp.name}__${theme}.png`)
          await page.screenshot({ path: outPath, fullPage: false })

          const layout = await checkLayoutOverflow(page)
          if (layout.overflowX || layout.clipped.length > 0) {
            layoutFindings.push({
              path: appPath,
              viewport: vp.name,
              theme,
              overflowX: layout.overflowX,
              clipped: layout.clipped,
            })
          }
        }
      }
    }

    // Popup screenshots for candidate, employer, hr-services
    for (const popup of [
      { name: "popup_candidate", path: "/dashboard/candidates" },
      { name: "popup_employer", path: "/dashboard/employers" },
      { name: "popup_hr", path: "/dashboard/hr-services" },
    ]) {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(popup.path, { waitUntil: "networkidle" })
      const row = page.getByRole("list", { name: / list$/ }).getByRole("listitem").first().getByRole("button").first()
      if ((await row.count()) > 0) {
        await row.click()
        await page.waitForTimeout(400)
        for (const vp of VIEWPORTS) {
          await page.setViewportSize({ width: vp.width, height: vp.height })
          for (const theme of THEMES) {
            await page.emulateMedia({ colorScheme: theme })
            await page.evaluate((t) => document.documentElement.classList.toggle("dark", t === "dark"), theme)
            await page.waitForTimeout(150)
            await page.screenshot({
              path: path.join(SCREENSHOT_ROOT, `${popup.name}__${vp.name}__${theme}.png`),
              fullPage: false,
            })
          }
        }
        await page.keyboard.press("Escape").catch(() => {})
      }
    }

    console.log(`[AXE_FINDINGS_COUNT] ${axeFindings.length}`)
    if (axeFindings.length > 0) {
      console.log(`[AXE_FINDINGS]`, JSON.stringify(axeFindings))
    }
    console.log(`[LAYOUT_FINDINGS_COUNT] ${layoutFindings.length}`)
    if (layoutFindings.length > 0) {
      console.log(`[LAYOUT_FINDINGS]`, JSON.stringify(layoutFindings.slice(0, 30)))
    }
  })
})
