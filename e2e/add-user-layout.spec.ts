import { expect, test } from "@playwright/test"
import { signInAsFirstAdmin, waitForHydration } from "./first-admin"

/** The Add a user dialog: Generate stays level with the password input and nothing is cut, from small phones to desktop. */
test("Add a user lines up at every width", async ({ page }, testInfo) => {
  await signInAsFirstAdmin(page)
  await page.goto("/dashboard/admin/users")
  await waitForHydration(page, "header button")
  await page.getByRole("button", { name: "Add user" }).click()
  const dialog = page.getByRole("dialog", { name: "Add a user" })
  await expect(dialog).toBeVisible()
  const input = dialog.locator('input[name="password"]')
  const generate = dialog.getByRole("button", { name: "Generate" })

  const check = async (state: string) => {
    for (const width of [320, 390, 640, 768, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      await expect
        .poll(
          async () => {
            const [i, g] = [await input.boundingBox(), await generate.boundingBox()]
            return i && g ? Math.max(Math.abs(i.y - g.y), Math.abs(i.height - g.height)) : 99
          },
          { message: `Generate is level with the input at ${width}px (${state})`, timeout: 5_000 },
        )
        .toBeLessThanOrEqual(1)
      const label = await dialog.locator('[data-form-field="password"] label').boundingBox()
      expect(label!.height, `label stays on one line at ${width}px`).toBeLessThan(28)
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), `no sideways scroll at ${width}px`).toBeLessThanOrEqual(0)
      await page.screenshot({ path: testInfo.outputPath(`add-user-${state}-${width}.png`) })
    }
  }

  await input.fill("short")
  await input.blur()
  await expect(dialog.getByText("Use at least 12 characters.")).toBeVisible()
  await check("error")
  await generate.click()
  await expect(dialog.getByText("Use at least 12 characters.")).toBeHidden()
  await check("filled")
})
