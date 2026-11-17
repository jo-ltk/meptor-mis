// Logs in through the real login screens (Frappe and Metabase) and stores the session for the other tests.
const { test, expect } = require("@playwright/test");
const C = require("../lib/creds");

test("login to Meptor MIS (Frappe) and Metabase", async ({ page }) => {
	await page.goto("http://mis.localhost:8080/login");
	await expect(page.locator("img.app-logo, .app-logo, img[src*='meptor']").first()).toBeVisible();
	await page.fill("#login_email", C.frappe.user);
	await page.fill("#login_password", C.frappe.password);
	await page.getByRole("button", { name: "Continue", exact: true }).click();
	await page.waitForURL(/\/(app|desk)/, { timeout: 30_000 });

	await page.goto("http://localhost:3000/auth/login");
	await page.fill("input[name=username]", C.metabase.user);
	await page.fill("input[name=password]", C.metabase.password);
	await page.click("button[type=submit]");
	await page.waitForURL((u) => !u.pathname.startsWith("/auth"), { timeout: 30_000 });
	await page.context().storageState({ path: ".auth/state.json" });
});
