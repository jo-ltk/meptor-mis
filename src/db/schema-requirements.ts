/**
 * Relations that the running code needs and that only the newest migrations create. The readiness probe checks them so a build
 * deployed ahead of `pnpm db:migrate` reports "schema_behind" instead of crashing pages such as the dashboard. When a migration adds
 * a table that a page reads on every request, add it here.
 */
/** Functions only the newest migrations create (0053 team listing): admin/users crashes without it. */
export const REQUIRED_FUNCTIONS = ["public.app_list_organisation_members(uuid, text)"] as const

export const REQUIRED_RELATIONS = [
  "public.dashboard_preferences", // 0043, read by /dashboard
  "public.organisation_licences", // 0044, read by every licence check
  "public.ad_spend", // 0049, read by the Google Ads and Meta Ads pages
  "public.vacancies", // 0052, read by the Vacancies page and lead details
  "public.candidate_submissions", // 0052, read by candidate/employer lead details
] as const

/** Rows from db.execute (postgres-js returns an array, PGlite an object with rows). */
export function executeRows<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[]
  return ((res as { rows?: T[] } | null | undefined)?.rows ?? []) as T[]
}
