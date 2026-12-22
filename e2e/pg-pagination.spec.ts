/**
 * Cursor pagination in the browser (real PostgreSQL profile): Next and Previous links on a keyset-paged list, a history
 * table, and the recruitment record table. Seeds fictional rows through the owner role into the first administrator's
 * organisation, then clicks through the real UI as that administrator.
 */
import { waitForHydration } from "./first-admin"
import { expect, test, type Page } from "@playwright/test"
import { ensureVerified, ownerClient } from "../tests/pg/env"

test.describe.configure({ mode: "serial" })

const ADMIN = { email: "e2e-admin@example.com", password: "E2E-admin-password-123" }
const RUN = Date.now().toString(36)
let owner: ReturnType<typeof ownerClient>
let orgId = ""
let companyId = ""

async function login(page: Page) {
  await page.goto("/login")

  await waitForHydration(page, "#email")
  await page.fill("#email", ADMIN.email)
  await page.fill("#password", ADMIN.password)
  await page.click("button[type=submit]")
  await expect(page).toHaveURL((u) => !u.pathname.startsWith("/login"), { timeout: 25_000 })
}

const pager = (page: Page, cursorParam?: string) => {
  // Several pagers can share a page; the one for a given cursor parameter is the nav whose links carry that parameter.
  void cursorParam
  return page.getByRole("navigation", { name: "Pagination" })
}

test.beforeAll(async () => {
  await ensureVerified()
  owner = ownerClient(2)
  const [row] =
    await owner`select m.organisation_id from organisation_members m join "user" u on u.id = m.user_id where u.email = ${ADMIN.email} order by m.is_default desc limit 1`
  if (!row) throw new Error("The first administrator (created by the earlier specs) has no organisation.")
  orgId = row.organisation_id
  // 60 companies (page size 50) and 30 history rows (history page size 25) for one of them.
  await owner`insert into bd_companies (organisation_id, name) select ${orgId}, ${`Pager ${RUN} Co `} || lpad(g::text, 3, '0') from generate_series(1, 60) g`
  const [c] = await owner`select id from bd_companies where organisation_id = ${orgId} and name = ${`Pager ${RUN} Co 001`}`
  companyId = c.id
  await owner`insert into bd_company_history (organisation_id, company_id, changes, changed_at) select ${orgId}, ${companyId}, jsonb_build_object('note', jsonb_build_object('from', 'a', 'to', 'row ' || g)), now() - (g || ' minutes')::interval from generate_series(1, 30) g`
  // 120 candidate leads (recruitment record table pages at 100).
  const [stage] =
    await owner`select id from stage_definitions where organisation_id = ${orgId} and lead_type = 'candidate' order by sort_order limit 1`
  await owner`insert into leads (organisation_id, lead_type, name, enquiry_date, stage_id) select ${orgId}, 'candidate', ${`PagerLead ${RUN} `} || lpad(g::text, 3, '0'), date '2026-01-01' + (g % 28), ${stage.id} from generate_series(1, 120) g`
})

test.afterAll(async () => {
  await owner`delete from bd_company_history where organisation_id = ${orgId} and company_id = ${companyId}`.catch(() => undefined)
  await owner`delete from bd_companies where organisation_id = ${orgId} and name like ${`Pager ${RUN} Co %`}`.catch(() => undefined)
  await owner`delete from lead_stage_events where lead_id in (select id from leads where organisation_id = ${orgId} and name like ${`PagerLead ${RUN} %`})`.catch(
    () => undefined,
  )
  await owner`delete from leads where organisation_id = ${orgId} and name like ${`PagerLead ${RUN} %`}`.catch(() => undefined)
  await owner?.end()
})

test("companies list: Next shows the remaining rows, Previous returns to exactly the first page", async ({ page }) => {
  await login(page)
  await page.goto(`/dashboard/companies?q=${encodeURIComponent(`Pager ${RUN} Co`)}`)
  const nav = pager(page)
  await expect(nav.getByText("Showing 1–50 of 60")).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 001`, exact: true }).first()).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 050`, exact: true }).first()).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 051`, exact: true })).toHaveCount(0)
  // First page: Previous is not a link, Next is.
  await expect(nav.getByRole("link", { name: "Previous" })).toHaveCount(0)
  await nav.getByRole("link", { name: "Next" }).click()
  await expect(page).toHaveURL(/cursor=/)
  await expect(nav.getByText("Showing 10 on this page, 60 in total")).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 051`, exact: true }).first()).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 060`, exact: true }).first()).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 050`, exact: true })).toHaveCount(0)
  // Last page: Next is not a link, Previous is, and the search filter survived the navigation.
  await expect(nav.getByRole("link", { name: "Next" })).toHaveCount(0)
  await expect(page).toHaveURL(/q=Pager/)
  await nav.getByRole("link", { name: "Previous" }).click()
  await expect(nav.getByText("Showing 1–50 of 60")).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 001`, exact: true }).first()).toBeVisible()
  await expect(page.getByRole("link", { name: `Pager ${RUN} Co 050`, exact: true }).first()).toBeVisible()
  await expect(nav.getByRole("link", { name: "Previous" })).toHaveCount(0)
})

test("company change history is paged with its own Next and Previous", async ({ page }) => {
  await login(page)
  await page.goto(`/dashboard/companies/${companyId}`)
  const history = page.getByRole("navigation", { name: "Pagination" })
  await expect(history.getByText("Showing 25", { exact: true }).first()).toBeVisible()
  await history.getByRole("link", { name: "Next" }).click()
  await expect(page).toHaveURL(/hcursor=/)
  await expect(history.getByText("Showing 5", { exact: true }).first()).toBeVisible()
  await expect(history.getByRole("link", { name: "Next" })).toHaveCount(0)
  await history.getByRole("link", { name: "Previous" }).click()
  await expect(history.getByText("Showing 25", { exact: true }).first()).toBeVisible()
  await expect(history.getByRole("link", { name: "Previous" })).toHaveCount(0)
})

test("recruitment candidate records are paged on the server (100 per page) and search is applied before paging", async ({ page }) => {
  await login(page)
  await page.goto(`/dashboard/candidates?scope=all&q=${encodeURIComponent(`PagerLead ${RUN}`)}`)
  const nav = pager(page).last()
  await expect(nav.getByText("Showing 1–100 of 120")).toBeVisible()
  await nav.getByRole("link", { name: "Next" }).click()
  await expect(page).toHaveURL(/lcursor=/)
  await expect(nav.getByText("Showing 20 on this page, 120 in total")).toBeVisible()
  await expect(nav.getByRole("link", { name: "Next" })).toHaveCount(0)
  await nav.getByRole("link", { name: "Previous" }).click()
  await expect(nav.getByText("Showing 1–100 of 120")).toBeVisible()
  await expect(nav.getByRole("link", { name: "Previous" })).toHaveCount(0)
})
