/**
 * Route warm-up for `next dev` browser runs.
 *
 * In dev mode Turbopack compiles an API route's whole module graph on its first request. The Excel/CSV
 * export routes (ExcelJS + the reporting engine + the Business Development service) take roughly a
 * minute to compile on a cold dev server — far longer than a test step or a request timeout, so the
 * first test to hit them looks like an API timeout while the compile runs. The handler itself then
 * answers in about a second.
 *
 * This global setup requests the heavy routes once (signed out: they answer 401/403 in well under a
 * second AFTER the compile, which is exactly what we want) before any test starts, so no test pays
 * the cold-compile cost inside its own timeout budget.
 */
const WARM_ROUTES = [
  "/api/exports/weekly?format=csv",
  "/api/exports/leads?type=candidate",
  "/api/exports/income",
  "/api/exports/targets",
  "/api/exports/recruitment-balances",
  "/api/exports/bd-balances",
  "/api/imports/00000000-0000-4000-8000-000000000000/rejected",
  "/api/imports/00000000-0000-4000-8000-000000000000/file",
  "/api/business-development/invoices/00000000-0000-4000-8000-000000000000/balance",
  "/api/business-development/companies",
  // Page routes compile on first hit in next dev; warm them unauthenticated (redirect/401) so CRUD flows don't pay cold-compile cost.
  "/login",
  "/setup",
  "/dashboard/candidates/new",
  "/dashboard/candidates?scope=all",
  "/dashboard/leads/new?type=employer",
  "/dashboard/employers?scope=all",
  "/dashboard/leads/new?type=hr_service",
  "/dashboard/hr-services?scope=all",
  "/dashboard/imports",
  "/dashboard/imports/history",
  "/dashboard/admin/users",
]

export default async function globalSetup() {
  const base = process.env.E2E_BASE_URL
  if (!base) throw new Error("E2E_BASE_URL must be set before Playwright starts (both configs set it).")
  for (const route of WARM_ROUTES) {
    const start = Date.now()
    try {
      const res = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(300_000), redirect: "manual" })
      console.log(`[warmup] ${route} -> ${res.status} in ${Date.now() - start}ms`)
    } catch (e) {
      console.error(`[warmup] ${route} FAILED in ${Date.now() - start}ms: ${e}`)
      throw e
    }
  }
}
