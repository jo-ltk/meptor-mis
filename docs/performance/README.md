# Capacity test setup and runbook

This test targets a dedicated staging application only. It must never point to production. No command below was run in this audit because staging settings and credentials are unavailable and k6 is not installed.

## Required environment

Provide these in a local ignored environment or the shell, never commit them:

- `STAGING_BASE_URL`: bare HTTPS origin of the staging deployment.
- `STAGING_ALLOWED_HOSTS`: comma-separated exact allowlist containing only that staging hostname.
- `STAGING_QA_EMAIL` and `STAGING_QA_PASSWORD`: dedicated staging-only QA account.
- `STAGING_CONFIRMATION=staging`: operator confirmation that this is the dedicated staging deployment and its database is synthetic-only.
- `PROFILE`: one of the profiles listed in `k6/meptor-staging.js`.
- Optional `VUS_MAX` (default 50; hard maximum 50), `K6_STEADY_SECONDS` (default 20 per step), and `K6_RAMP_SECONDS` (default 10 per step).

The application URL allowlist guards against accidental production host use. The explicit confirmation is an operator assertion; it does not independently verify the connected database. Before the first request, the owner must verify the staging deployment's database project identity in its private dashboard. Never pass credentials as command-line arguments because process listings may expose them.

## Install / run

Install k6 using the machine's approved package manager, then run locally from the repository root with environment variables supplied securely:

```powershell
k6 run .\docs\performance\k6\meptor-staging.js
```

The script performs one staging sign-in in `setup()`, passes its session cookie to VUs without printing it, and executes GET-only page requests. It uses the fixed ramp `1, 2, 5, 10, 15, 20, 30, 40, 50` VUs; lower `VUS_MAX` to stop earlier. Supported `PROFILE` values are `dashboard_only`, `dashboard_candidate`, `dashboard_candidate_employer`, `through_hr_services`, `through_meta_ads`, `through_google_ads`, `through_income`, `through_weekly`, `through_monthly`, `full_revised`, `full_existing`, `full_no_ads`, and `full_no_heavy_reports`. Run one profile per invocation so results are comparable. It does not send mutations, exports, assistant requests, ad API calls, or production requests. Do not interpret this page-only harness as complete capacity testing.

If k6 returns a non-2xx response, the run continues to capture threshold metrics, but the operator should stop immediately if the original safety thresholds are crossed. Do not continue ramping after a connection-limit error, repeated connection timeout, sustained 5xx >1%, p95 >5 seconds for normal operations, CPU >85% for three minutes, data-integrity issue, or cost/API budget breach.

## Test sequence after staging is verified

1. One VU, `dashboard_only`, verify staging account and role.
2. Run each cumulative combination profile at 1/2/5/10 VUs first; inspect Supabase/Vercel metrics before proceeding.
3. Continue 15/20/30/40/50 only if the prior stage is within stop limits. Do not exceed 50 without explicit approval.
4. Repeat key levels. Capture p50/p90/p95/p99, request rate, error rate, and role-separated Supavisor/Postgres and Vercel metrics.
5. The current harness can compare `full_no_ads` and `full_no_heavy_reports`. AI, dashboard-chart, and export removal comparisons are not implemented yet because they require distinct API/UI workload paths; do not report them as measured from this script.
6. Add synthetic write/transaction tests only after preparing isolated disposable records and validating the UI/server-action call flows. Run with unique identifiers and cleanup limited to the staging project.

## Scenario limitations

Each VU shares the one session created in setup. This avoids triggering the app's five-sign-ins-per-minute-per-client-address rule and focuses the run on authenticated application reads. It does not measure concurrent sign-in/session creation capacity. Test auth separately with dedicated accounts and a rate-limit-aware staged pace. Viewer and other-role tests also require separately authenticated sessions and should be added as separate runs.

The app's AI assistant is an API POST (`/api/assistant`) rather than a standalone page; it is intentionally excluded from this GET-only harness. Main load-test AI calls should use the app's data-only mode or a staging-only mock after confirming no external provider is called. Weekly/monthly pages are included; export endpoints are intentionally excluded because they can be expensive and need specific authorization/data checks.

## Evidence handling

Save k6 JSON output and Supabase/Vercel metric exports under an ignored local directory first. Before copying summaries into `MEPTOR_CAPACITY_TEST_REPORT.md`, redact emails, cookies, credentials, token values, personal records, and sensitive query parameters. Preserve exact failure codes and aggregate metric timestamps. Do not commit raw auth logs or environment data.
