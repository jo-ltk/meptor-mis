import { onVercel } from "@/lib/hosting"

/**
 * User-facing features that exist in code but are not offered in this release (see docs/archive/MEPTOR-FEATURE-READINESS-MATRIX.md).
 * Hiding happens only here and where these helpers are called: the code, the stored data and the underlying services are kept.
 * Server-only for the env-based checks: pass their results to client components as props.
 */
type Env = Record<string, string | undefined>

export const INTEGRATIONS_PATH = "/dashboard/admin/integrations"
export const BACKUPS_PATH = "/dashboard/admin/backups"

/**
 * Organisation integrations (Resend, OpenRouter, storage, Google/Meta Ads, webhook). Credentials can be saved, but nothing in
 * the app reads them yet: email and the assistant use server environment variables, and no ads API is called. Off unless
 * MIS_FEATURE_INTEGRATIONS=on, which should only be set once a provider really uses the stored credentials.
 */
export function integrationsOffered(env: Env = process.env): boolean {
  return env.MIS_FEATURE_INTEGRATIONS === "on"
}

/**
 * "Back up now" writes to a folder on the computer running the app, so it is refused on the hosted site (src/lib/backup/local-backup.ts).
 * Offered only off Vercel and when local backups are switched on (LOCAL_BACKUP_ENABLED=1).
 */
export function localBackupsOffered(env: Env = process.env): boolean {
  return !onVercel(env) && env.LOCAL_BACKUP_ENABLED === "1"
}

/** Organisation "Plan and billing" and "Payments (Razorpay)" tabs: no payment provider is connected in this release. */
export const ORGANISATION_BILLING_TABS = false
export const ORGANISATION_BILLING_TAB_IDS = ["billing", "payments"] as const

/** Menu entries to leave out in this environment. */
export function unavailableNavHrefs(env: Env = process.env): string[] {
  return [...(integrationsOffered(env) ? [] : [INTEGRATIONS_PATH]), ...(localBackupsOffered(env) ? [] : [BACKUPS_PATH])]
}
