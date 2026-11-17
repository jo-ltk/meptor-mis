// Phone-sized checks (390×844, touch): navigation, dashboard, forms and reports without horizontal scrolling.
const { test, expect } = require("@playwright/test");
const { F, MB, watch } = require("./helpers");

const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);

test("mobile: dashboard is single-column, actions reachable, no sideways scrolling", async ({ page }) => {
	const issues = watch(page);
	await page.goto(`${F}/app/meptor-mis`);
	const root = page.locator(".md");
	await expect(root.locator(".md-kpi").first()).toBeVisible();
	await expect(root.getByRole("button", { name: /Add Candidate Enquiry/ })).toBeInViewport();
	const box = await root.getByRole("button", { name: /Add Candidate Enquiry/ }).boundingBox();
	expect(box.height).toBeGreaterThanOrEqual(44); // touch target
	expect(await noHorizontalScroll(page)).toBe(true);
	await page.screenshot({ path: "screenshots/final/dashboard-mobile.png", fullPage: true });
	expect(issues).toEqual([]);
});

test("mobile: sidebar menu opens and navigates to the Weekly MIS", async ({ page }) => {
	const issues = watch(page);
	await page.goto(`${F}/app/meptor-mis`);
	await page.getByRole("button", { name: "Open or close the menu" }).first().click();
	// groups start collapsed on phones: open "Reports" first
	await page.locator(".body-sidebar").getByText("Reports", { exact: true }).first().click();
	const link = page.locator(".body-sidebar").getByText("Weekly MIS", { exact: true });
	await expect(link).toBeVisible();
	await page.screenshot({ path: "screenshots/final/sidebar-mobile.png" });
	await link.click();
	await expect(page).toHaveURL(/query-report\/Weekly(%20| )MIS/);
	await expect(page.locator(".dt-row").nth(3)).toBeVisible();
	await page.screenshot({ path: "screenshots/final/weekly-report-mobile.png" });
	expect(issues).toEqual([]);
});

test("mobile: add-enquiry form fits the screen", async ({ page }) => {
	await page.goto(`${F}/app/meptor-mis`);
	await page.locator(".md").getByRole("button", { name: /Add Employer Enquiry/ }).click();
	const dlg = page.locator(".modal.show .modal-dialog");
	await expect(dlg.locator('input[data-fieldname="organization"]')).toBeVisible();
	const b = await dlg.boundingBox();
	expect(b.width).toBeLessThanOrEqual(390);
	expect(await noHorizontalScroll(page)).toBe(true);
	await page.screenshot({ path: "screenshots/final/add-employer-mobile.png" });
	await dlg.getByRole("button", { name: "Cancel" }).click();
});

test("mobile: CRM list and Metabase dashboard render", async ({ page }) => {
	await page.goto(`${F}/crm/leads/view/${encodeURIComponent("Follow-ups Due")}`);
	await expect(page.getByText(/\(DEMO\)/).first()).toBeVisible();
	await page.screenshot({ path: "screenshots/final/crm-followups-mobile.png" });
	await page.goto(MB + "/collection/root");
	const id = await page.evaluate(async () => (await (await fetch("/api/dashboard/")).json()).find((d) => d.name === "Meptor Weekly MIS" && !d.archived).id);
	await page.goto(`${MB}/dashboard/${id}`);
	await expect(page.locator('[data-testid="dashcard"]').first()).toBeVisible();
	await page.waitForLoadState("networkidle");
	await page.screenshot({ path: "screenshots/final/mb-weekly-mobile.png", fullPage: true });
});
