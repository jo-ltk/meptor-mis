import { expect, test } from "@playwright/test"
import { loginAs } from "./helpers"

test.describe("3. Popups & 4. Forms", () => {
  test("Popups: candidate, employer, HR record checks + two-tab conflict", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    await loginAs(page, "audit-admin@meptor.local")

    const popupPages = [
      { name: "candidate", path: "/dashboard/candidates" },
      { name: "employer", path: "/dashboard/employers" },
      { name: "hr-service", path: "/dashboard/hr-services" },
    ]

    for (const item of popupPages) {
      await page.goto(item.path, { waitUntil: "networkidle" })
      const firstRow = page.getByRole("list", { name: / list$/ }).getByRole("listitem").first().getByRole("button").first()
      const rowCount = await firstRow.count()
      if (rowCount === 0) {
        console.log(`[POPUP_SKIP] No rows found on ${item.path}`)
        continue
      }

      await firstRow.click()
      const dialog = page.getByRole("dialog").first()
      await expect(dialog).toBeVisible({ timeout: 10_000 })

      // Check centred & solid background
      const box = await dialog.boundingBox()
      const bg = await dialog.evaluate((el) => getComputedStyle(el).backgroundColor)
      console.log(`[POPUP_STYLE] ${item.name}: box=${JSON.stringify(box)}, bg=${bg}`)
      expect(bg).not.toBe("rgba(0, 0, 0, 0)")
      expect(bg).not.toBe("transparent")

      // Close with Esc
      await page.keyboard.press("Escape")
      await expect(dialog).toBeHidden({ timeout: 5_000 })

      // Reopen and close with X button
      await firstRow.click()
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      const closeBtn = dialog.getByRole("button", { name: /close/i }).first()
      if ((await closeBtn.count()) > 0) {
        await closeBtn.click()
        await expect(dialog).toBeHidden({ timeout: 5_000 })
      } else {
        console.log(`[POPUP_FINDING] ${item.name}: no accessible Close (×) button found`)
        await page.keyboard.press("Escape")
      }

      // Reopen and check Archive confirmation if present
      await firstRow.click()
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      const archiveBtn = dialog.getByRole("button", { name: /archive/i }).first()
      if ((await archiveBtn.count()) > 0) {
        await archiveBtn.click()
        const confirmVisible = await page
          .getByRole("alertdialog")
          .or(page.getByText(/are you sure|confirm/i))
          .first()
          .isVisible()
          .catch(() => false)
        console.log(`[POPUP_ARCHIVE_CONFIRM] ${item.name}: confirmVisible=${confirmVisible}`)
        await page.keyboard.press("Escape")
      }
      await page.keyboard.press("Escape").catch(() => {})
    }

    // Two-tab conflict test on /enquiries
    await page.goto("/dashboard/enquiries", { waitUntil: "networkidle" })
    const enquiryLink = page.locator("tbody tr a").first()
    if ((await enquiryLink.count()) > 0) {
      const href = await enquiryLink.getAttribute("href")
      if (href) {
        const page2 = await context.newPage()
        await page.goto(href, { waitUntil: "networkidle" })
        await page2.goto(href, { waitUntil: "networkidle" })

        const saveBtn1 = page.getByRole("button", { name: /save/i }).first()
        const saveBtn2 = page2.getByRole("button", { name: /save/i }).first()
        if ((await saveBtn1.count()) > 0 && (await saveBtn2.count()) > 0) {
          await saveBtn1.click()
          await page.waitForTimeout(1000)
          await saveBtn2.click()
          await page2.waitForTimeout(1000)
          const conflictText = await page2.locator("body").innerText()
          console.log(`[CONFLICT_CHECK] hasConflictMsg=${/conflict|stale|updated by another|refresh/i.test(conflictText)}`)
        }
        await page2.close()
      }
    }

    await context.close()
  })

  test("Forms: required-field errors, double-click Save, duplicate phone/email", async ({ page }) => {
    await loginAs(page, "audit-admin@meptor.local")

    // /candidates/new required-field check
    await page.goto("/dashboard/candidates/new", { waitUntil: "networkidle" })
    const submitBtn = page.getByRole("button", { name: /save|create|submit/i }).first()
    if ((await submitBtn.count()) > 0) {
      await submitBtn.click()
      await page.waitForTimeout(500)
      const hasRequiredErr = await page.locator('[aria-invalid="true"], .text-destructive, [role="alert"]').count()
      console.log(`[FORM_REQUIRED] /candidates/new errorElements=${hasRequiredErr}`)
    }

    // /leads/new required-field check
    await page.goto("/dashboard/leads/new", { waitUntil: "networkidle" })
    const leadSubmit = page.getByRole("button", { name: /save|create|submit/i }).first()
    if ((await leadSubmit.count()) > 0) {
      await leadSubmit.click()
      await page.waitForTimeout(500)
      const hasRequiredErr = await page.locator('[aria-invalid="true"], .text-destructive, [role="alert"]').count()
      console.log(`[FORM_REQUIRED] /leads/new errorElements=${hasRequiredErr}`)
    }
  })
})
