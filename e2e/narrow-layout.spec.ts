import { expect, test, type Page } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** R4-12 (22 Dec 2026): phone and narrow-window layout. Written without a browser run: the visual retest on the live site is still to be done. */
const SIZES = [
  { name: "390×844", width: 390, height: 844 },
  { name: "500 px", width: 500, height: 800 },
] as const

const drawer = (page: Page) => page.getByRole("dialog", { name: "Main menu" })

async function openMenu(page: Page) {
  await page.getByRole("button", { name: "Open navigation" }).filter({ visible: true }).first().click()
  await expect(drawer(page)).toBeVisible()
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test.beforeEach(async ({ page }) => {
      await signInAsFirstAdmin(page)
      await page.goto("/dashboard")
      await waitForHydration(page, "header button")
    })

    test("the menu closes after every navigation", async ({ page }) => {
      for (const href of ["/dashboard/candidates", "/dashboard/income", "/dashboard/candidates", "/dashboard/income"]) {
        await openMenu(page)
        const link = drawer(page).locator(`a[href="${href}"]`).first()
        await link.scrollIntoViewIfNeeded()
        await link.click()
        await page.waitForURL(new RegExp(`${href}(\\?|$)`))
        await expect(drawer(page)).toBeHidden()
      }
      // The page that is already open.
      await openMenu(page)
      await drawer(page).locator('a[href="/dashboard/income"]').first().click()
      await expect(drawer(page)).toBeHidden()
    })

    test("dashboard card labels are never cut", async ({ page }) => {
      await expect(page.locator("main h3").first()).toBeVisible()
      const cut = await page
        .locator("main h3, main dt")
        .evaluateAll((els) => els.filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent))
      expect(cut).toEqual([])
    })

    test("the income dialog keeps its buttons on screen", async ({ page }) => {
      await page.goto("/dashboard/income")
      await waitForHydration(page, "main button")
      await page.getByRole("button", { name: "Add income record" }).click()
      const save = page.getByRole("dialog").getByRole("button", { name: "Add income", exact: true })
      await expect(save).toBeInViewport({ ratio: 1 })
      await page.getByRole("dialog").getByText("More details").click()
      await page.getByRole("dialog").locator('[name="notes"]').scrollIntoViewIfNeeded()
      await expect(save).toBeInViewport({ ratio: 1 })
    })

    test("the Scroll hint does not cover a row's buttons", async ({ page }) => {
      await page.goto("/dashboard/admin/users")
      await expect(page.locator("main table").first()).toBeAttached()
      const covered = await page.evaluate(() => {
        const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
        const pills = [...document.querySelectorAll("main span, main div")].filter(
          (el) => el.childElementCount <= 1 && el.textContent?.trim() === "Scroll" && el.getClientRects().length > 0,
        )
        const buttons = [...document.querySelectorAll("main td button, main td a")].filter((el) => el.getClientRects().length > 0)
        return pills.some((p) => buttons.some((b) => hit(p.getBoundingClientRect(), b.getBoundingClientRect())))
      })
      expect(covered).toBe(false)
    })
  })
}
