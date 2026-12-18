import fs from "node:fs"
import path from "node:path"
import { expect, test } from "@playwright/test"
import { loginAs } from "./helpers"

test.describe("7. Imports & 8. Burst", () => {
  test("Imports: good file, bad rows, formulas, wrong headers", async ({ page }) => {
    await loginAs(page, "audit-admin@meptor.local")
    await page.goto("/dashboard/imports", { waitUntil: "networkidle" })

    const tmpDir = path.resolve(process.cwd(), "test-results", "ui-audit", "import-fixtures")
    fs.mkdirSync(tmpDir, { recursive: true })

    const fixtures = [
      {
        name: "good.csv",
        content: "Name,Phone,Email,Source\nAudit Candidate,9876543210,audit.cand@example.com,Walk-in\n",
      },
      {
        name: "bad-rows.csv",
        content: "Name,Phone,Email,Source\n,invalid-phone,not-an-email,\n",
      },
      {
        name: "formulas.csv",
        content: "Name,Phone,Email,Source\n=1+1,9876543211,=CMD|' /C calc'!A0,Walk-in\n",
      },
      {
        name: "wrong-headers.csv",
        content: "Foo,Bar,Baz\n1,2,3\n",
      },
    ]

    for (const f of fixtures) {
      const filePath = path.join(tmpDir, f.name)
      fs.writeFileSync(filePath, f.content, "utf8")

      await page.goto("/dashboard/imports", { waitUntil: "networkidle" })
      const fileInput = page.locator('input[type="file"]').first()
      if ((await fileInput.count()) === 0) {
        console.log(`[IMPORT_SKIP] No file input found on /imports`)
        break
      }
      await fileInput.setInputFiles(filePath)
      await page.waitForTimeout(1500)
      const bodyText = await page.locator("body").innerText()
      const snippet = bodyText.replace(/\s+/g, " ").slice(0, 300)
      console.log(`[IMPORT_RESULT] ${f.name}: ${snippet}`)
    }
  })

  test("Burst: 20 parallel page loads with DATABASE_POOL_MAX=3", async ({ browser }) => {
    const context = await browser.newContext()
    const seedPage = await context.newPage()
    await loginAs(seedPage, "audit-admin@meptor.local")
    await seedPage.close()

    const urls = Array.from({ length: 20 }, (_, i) =>
      i % 4 === 0
        ? "/dashboard/candidates"
        : i % 4 === 1
          ? "/dashboard/employers"
          : i % 4 === 2
            ? "/dashboard/enquiries"
            : "/dashboard/reports",
    )

    const results = await Promise.all(
      urls.map(async (u, idx) => {
        const p = await context.newPage()
        try {
          const resp = await p.goto(u, { waitUntil: "domcontentloaded", timeout: 30_000 })
          return { idx, url: u, status: resp?.status() ?? 0, error: null }
        } catch (err) {
          return { idx, url: u, status: 0, error: err instanceof Error ? err.message : String(err) }
        } finally {
          await p.close()
        }
      }),
    )

    const failures = results.filter((r) => r.status >= 500 || r.status === 0 || r.error !== null)
    console.log(`[BURST_RESULTS] total=20 failures=${failures.length}`, JSON.stringify(failures))
    expect(failures).toEqual([])
    await context.close()
  })
})
