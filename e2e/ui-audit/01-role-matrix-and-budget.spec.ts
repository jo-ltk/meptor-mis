import { expect, test } from "@playwright/test"
import { APP_PAGES, isExtensionNoise, loginAs, ROLES } from "./helpers"

test.describe("1. Role matrix & 2. Request budget", () => {
  for (const { role, email } of ROLES) {
    test(`role=${role} visits all app pages without 500 or console errors`, async ({ page }) => {
      const consoleErrors: string[] = []
      const pageErrors: string[] = []
      const rscOverBudget: Array<{ path: string; count: number }> = []
      const http500s: Array<{ path: string; status: number }> = []
      const errorPages: string[] = []

      page.on("console", (msg) => {
        if (msg.type() === "error" && !isExtensionNoise(msg.text())) {
          consoleErrors.push(msg.text())
        }
      })
      page.on("pageerror", (err) => {
        if (!isExtensionNoise(err.message)) {
          pageErrors.push(err.message)
        }
      })

      await loginAs(page, email)

      for (const path of APP_PAGES) {
        let rscCount = 0
        const onReq = (req: import("@playwright/test").Request) => {
          const url = req.url()
          const headers = req.headers()
          if (url.includes("_rsc=") || headers["rsc"] === "1" || headers["next-router-prefetch"] === "1") {
            rscCount++
          }
        }
        page.on("request", onReq)

        const resp = await page.goto(path, { waitUntil: "domcontentloaded" })
        await page.waitForTimeout(3000)
        page.off("request", onReq)

        const status = resp?.status() ?? 0
        if (status >= 500) {
          http500s.push({ path, status })
        }

        const bodyText = await page
          .locator("body")
          .innerText()
          .catch(() => "")
        if (/Application error|Something went wrong|Internal Server Error/i.test(bodyText)) {
          errorPages.push(path)
        }

        if (rscCount > 5) {
          rscOverBudget.push({ path, count: rscCount })
        }

        // Role-specific UI checks for viewer
        if (
          role === "viewer" &&
          ["/dashboard/candidates", "/dashboard/employers", "/dashboard/hr-services", "/dashboard/enquiries"].includes(path)
        ) {
          const editBtns = await page.getByRole("button", { name: /^(Edit|Save|Archive|Delete)$/i }).count()
          if (editBtns > 0) {
            console.log(`[ROLE_UI_FINDING] viewer sees ${editBtns} Edit/Save/Archive/Delete buttons on ${path}`)
          }
        }
      }

      if (rscOverBudget.length > 0) {
        console.log(`[RSC_BUDGET_OVER_5] role=${role}:`, JSON.stringify(rscOverBudget))
      }
      if (consoleErrors.length > 0) {
        console.log(`[CONSOLE_ERRORS] role=${role}:`, JSON.stringify(consoleErrors.slice(0, 10)))
      }
      if (pageErrors.length > 0) {
        console.log(`[PAGE_ERRORS] role=${role}:`, JSON.stringify(pageErrors.slice(0, 10)))
      }

      expect(http500s, `HTTP 500s for ${role}`).toEqual([])
      expect(errorPages, `Error pages for ${role}`).toEqual([])
      expect(pageErrors, `Page errors for ${role}`).toEqual([])
      expect(consoleErrors, `Console errors for ${role}`).toEqual([])
    })
  }
})
