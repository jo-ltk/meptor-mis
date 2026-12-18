# Meptor MIS — Final Production Readiness Report

Date: 2026-12-12. Branch `feature/marketing-site`, uncommitted working tree.

This report covers the remaining items from:

- `MEPTOR-PRODUCTION-OPTIMISATION-REPORT.md` (section 11, "Remaining issues")
- `MEPTOR-VERCEL-CPU-ROOT-CAUSE-REPORT-cline.md`
- `MEPTOR-LOCKED-ROADMAP.md`

**Not done in this round:**

- Nothing was committed or deployed.
- No Vercel, Supabase or production setting or data was touched.
- `pnpm test:pg` was not run.
- No migration was added.
- Other developers' uncommitted work in the same tree was left as it was.

**Google OAuth** stays a dummy in the code. The real client id and secret were not written to any file. The owner sets them in `.env.local` and in Vercel (section 13).

**CPU figures:** every number below was measured on a local Windows machine with synthetic data. None of them is a Vercel CPU figure. A CPU reduction can only be claimed after deployment and measurement (section 14, step 9).

---

## 1. Outstanding issues found

The first 14 items come from section 11 of the earlier optimisation report. Items 15–17 were found during this round.

| # | Issue | Source |
|---|---|---|
| 1 | The reporting engine loads every dataset for every report page, and hidden dashboard widgets are still computed | Opt. report 11.1, CPU report |
| 2 | `getActiveBranding` resolves the membership twice per render | Opt. report 11.2 |
| 3 | `revalidatePath("/dashboard","layout")` invalidates every report page | Opt. report 11.3 |
| 4 | Exports have no limits; the income export reads all payments and all user e-mails | Opt. report 11.4 |
| 5 | `/api/template` rebuilds the workbook on every request | Opt. report 11.5 |
| 6 | Import limits (50 MB, 100,000 rows) do not protect against a ZIP bomb or slow parsing | Opt. report 11.6 |
| 7 | Platform invoices, subscriptions and organisations, and organisation members and invitations, have no server-side page limit | Opt. report 11.7 |
| 8 | Rejected-row download needs only `reports:view`, but returns raw rejected rows | Opt. report 11.8 |
| 9 | `DemoBanner` reads the data mode outside a verified organisation context | Opt. report 11.9 |
| 10 | 4 billing GET routes log "`headers()` rejects when the prerender is complete" during `next build` | Opt. report 11.10 |
| 11 | The `organisation-workflows` E2E test depends on spec order and fills forms before hydration | Opt. report 11.11 |
| 12 | `router.refresh()` is called after server actions that already revalidate the page | Opt. report 11.12 |
| 13 | Client `fetch` callers do not use the shared `api-client` | Opt. report 11.13 |
| 14 | Real-Postgres runs for roadmap phases 4–6 are still pending | Roadmap, Opt. report 11.14 |
| 15 | `/api/imports/[id]/file` did not filter the batch by organisation in the query; it relied on RLS only | Found this round |
| 16 | The switcher's "Create organisation" item still opens `/dashboard/onboarding`, which now redirects users who already have an organisation | Found this round (app inconsistency) |
| 17 | Another session's migration `0046_demo_requests_resend_outbox.sql` briefly broke every database test (several statements without breakpoints) | Found this round; since fixed by its author |

## 2. Status of each issue

| # | Status | What was done, or why not |
|---|---|---|
| 1 | **Partial** | Lead-module and follow-up pages now load only the lead types and data they use. Hidden dashboard charts are no longer computed. Dashboard, weekly, monthly, income and assistant pages still load the full engine. No SQL aggregation was added (section 6). |
| 2 | **Fixed** | It now uses the render-scoped organisation lookup. |
| 3 | **Reviewed, kept** | Pages are dynamic, and an action response re-renders only the current page. Narrowing the paths saves no work and risks stale pages. |
| 4 | **Fixed** | 25,000-row cap with a clear 413 error, validated `from`/`to` date filters, counts taken before loading, payments and e-mails read only for the selected rows, and the transaction closes before the workbook is built. |
| 5 | **Fixed** | Per-organisation cache keyed by a hash of the settings, an ETag with 304 responses, and `private, no-cache`. |
| 6 | **Fixed** (limits) / **Partial** (processing) | A file that unpacks to more than 200 MB is rejected before parsing. Files are still parsed twice (analyse, then stage), and duplicate lookups are unchanged. |
| 7 | **Fixed** (API layer) | Keyset cursors, page size 1–100 (default 50), cursor validation, private no-store headers, and client "Load more" buttons. The platform SECURITY DEFINER functions still compute the full set inside the database; limiting there needs a migration. |
| 8 | **Fixed** | `imports:manage` is required, the button is hidden from other roles, the query filters by organisation, and the download is audited. |
| 9 | **Fixed** | The banner runs inside the verified organisation context and shows nothing when the user has no membership. RLS is not bypassed. |
| 10 | **Fixed** | `await connection()` added first in the 4 routes. `next build` no longer logs the error (section 10). |
| 11 | **Fixed** | Rewritten to be independent. It passes solo and together with `dashboard.spec.ts` (section 10). |
| 12 | **Fixed** | 7 redundant refreshes removed. Refreshes whose action does not revalidate the page were kept. |
| 13 | **Partial** | 5 more screens use `apiRequest`. `organisation-client.tsx` and the users row helpers still use raw `fetch`. |
| 14 | **Blocked** | It needs a disposable Postgres database. `pnpm test:pg` must not be run against QA. |
| 15 | **Fixed** | The query now filters by organisation id as well as RLS. |
| 16 | **Not fixed (reported)** | This is a product decision, not part of this scope. The E2E test creates the second organisation through `POST /api/organisations`, the endpoint the onboarding form uses. |
| 17 | **Resolved by its author** | Not edited by me. Section 10 shows the final suite running against the real `drizzle/` folder, with no workaround. |

## 3. Files changed in this round

**Reporting:**

- `src/lib/reporting/load.ts`
- `src/lib/reporting/engine.ts`
- `src/lib/reporting/reports.ts`
- `src/lib/page-context.ts`
- `src/components/dashboard/glance.tsx`
- `src/app/(app)/dashboard/page.tsx`
- `src/app/(app)/dashboard/lead-module.tsx`
- `src/app/(app)/dashboard/follow-ups/page.tsx`

**Pagination:**

- `src/lib/platform-admin.ts`
- API routes:
  - `src/app/api/platform/billing/invoices/route.ts`
  - `src/app/api/platform/billing/subscriptions/route.ts`
  - `src/app/api/platform/organisations/route.ts`
  - `src/app/api/organisations/current/members/route.ts`
  - `src/app/api/organisations/current/invitations/route.ts`
- Client pages:
  - `src/app/(app)/dashboard/admin/platform/page.tsx`
  - `src/app/(app)/dashboard/admin/platform/billing/invoices/page.tsx`
  - `src/app/(app)/dashboard/admin/platform/billing/subscriptions/page.tsx`

**Build errors:**

- `src/app/api/organisations/current/billing/plans/route.ts`
- `src/app/api/platform/billing/overview/route.ts`
- plus the two billing routes above

**Imports, exports and template:**

- `src/app/api/imports/[id]/rejected/route.ts`
- `src/app/api/imports/[id]/file/route.ts`
- `src/app/(app)/dashboard/imports/[id]/page.tsx`
- `src/lib/export-limits.ts` (new)
- `src/app/api/exports/[report]/route.ts`
- `src/lib/imports/parse.ts`
- `src/lib/imports/template.ts` (new)
- `src/app/api/template/route.ts`

**Organisation context:**

- `src/app/(app)/dashboard/layout.tsx` (DemoBanner)
- `src/lib/branding/current.ts`

**`router.refresh` removed:**

- `admin/archived/archived-table.tsx`
- `admin/backups/backup-client.tsx`
- `admin/settings/branding/branding-editor.tsx`
- `admin/settings/licence/licence-manager.tsx`
- `admin/settings/modules/modules-manager.tsx`
- `admin/users/users-client.tsx` (invite form only)

**`api-client` adoption:**

- `admin/integrations/page.tsx`
- `admin/billing/page.tsx`
- `admin/platform/billing/page.tsx`
- `src/components/organisation-switcher.tsx`
- `invitations/accept/page.tsx`

**E2E:**

- `e2e/first-admin.ts` (new)
- `e2e/organisation-workflows.spec.ts`

**Tests (new):**

- `tests/reporting-equivalence.test.ts`
- `tests/fixtures/reporting-golden.json`
- `tests/api-pagination.test.ts`
- `tests/import-downloads.test.ts`
- `tests/export-limits.test.ts`
- `tests/import-limits.test.ts`
- `tests/template-cache.test.ts`
- `tests/demo-banner-context.test.ts`

**Tests (extended):** `tests/team-management.test.ts`

The `admin/...` and `invitations/...` paths are under `src/app/(app)/dashboard/`.

Other modified or untracked files in the tree belong to other work and were not changed by this round, including migrations 0042–0046, the onboarding wizard, demo requests and the marketing site.

## 4. API routes

| Route | Change | Response |
|---|---|---|
| `GET /api/platform/billing/invoices` | `?cursor=&limit=`; `connection()` first | `{items, nextCursor, hasMore, pageSize}`; 400 on a bad cursor; `private, no-store` |
| `GET /api/platform/billing/subscriptions` | Same as invoices | Same as invoices |
| `GET /api/platform/organisations` | `?cursor=&limit=` | Same shape; 400 on a bad cursor; `private, no-store` |
| `GET /api/organisations/current/members` | Keyset by (name, id), ascending | Same shape; 400 on a bad cursor |
| `GET /api/organisations/current/invitations` | Keyset by (created_at, id), descending; the timestamp in the cursor is validated; fields are listed explicitly | Same shape; 400 on a bad cursor |
| `GET /api/organisations/current/billing/plans` | `connection()` first | Unchanged |
| `GET /api/platform/billing/overview` | `connection()` first | Unchanged |
| `GET /api/imports/[id]/rejected` | `imports:manage`; organisation filter; audit `import.download_rejected_rows` | 401 when signed out; 403 for other roles; 400 for a malformed id; 404 for another organisation's batch or an unknown id |
| `GET /api/imports/[id]/file` | Explicit organisation filter added | 404 for another organisation's batch |
| `GET /api/exports/[report]` | `from`/`to` (YYYY-MM-DD) for leads and income; row counts checked before loading | 400 for an invalid range; 413 above the row limit, with a message to split the range |
| `GET /api/template` | Cached per organisation and settings hash; ETag | 200, or 304 on a matching `If-None-Match`; `private, no-cache` |

All routes keep their existing authentication, permission checks and RLS context. No public caching was added. No `NEXT_PUBLIC_API_BASE_URL` was added: calls stay same-origin.

## 5. Limits

| Limit | Value | Where | Behaviour when exceeded |
|---|---|---|---|
| API page size | default 50, max 100 | `platform-admin.ts`, members and invitations routes (`clampPageSize`) | Values are clamped; a bad cursor returns 400 |
| Export rows | 25,000 per export | `src/lib/export-limits.ts` (`EXPORT_MAX_ROWS`) | 413 with a message to narrow `from`/`to`; nothing is cut off silently |
| Export date range | `from` ≤ `to`, real dates | `parseExportRange` | 400 |
| Import unpacked size (xlsx) | 200 MB | `src/lib/imports/parse.ts` (`XLSX_MAX_UNPACKED_BYTES`) | Rejected before parsing, with a clear message. Damaged archives and ZIP64 entries are also rejected. |
| Import file size and rows | Unchanged tenant settings (default 50 MB / 100,000 rows) | settings | Unchanged. The new 200 MB cap applies on top and is documented in code and here. |
| Template cache | 50 entries (LRU); one version per organisation | `src/lib/imports/template.ts` | Old versions are dropped; there is no sharing between organisations |

**Why 25,000 export rows:** the 50,000-row benchmark took 19 s and used about 165 MB of heap (section 8). That is too close to the serverless time and memory budget. 25,000 rows stays well inside it.

## 6. Reporting engine changes

**Formulas:** no formula was changed. The engine still receives the same rows for every view it renders.

**Selective loading** (`loadEngine` options `leadTypes` and `money`):

- Lead-module pages load only their own lead type, plus the platform filter when one is set.
- Follow-ups load no income or payment data.
- Events and HR rows are restricted to the loaded leads.
- Payments are restricted to the income entries of the current data mode.
- A separate `baselineEventCount` keeps the "data basis" figure correct when events are filtered.

**Stable ordering:** `ORDER BY created_at, id` for leads, income and payments, and `ORDER BY id` for events. Ties in top-10 lists no longer depend on the query plan.

**Hidden widgets:**

- `dashboard()` is split into `dashboardSummary()` and `dashboardCharts()`.
- The dashboard page computes the charts only when the "analysis" widget is visible.
- `dashboard()` still returns both halves for other callers.

**Engine internals:** lead lists per type and platform are memoised once per engine instance. Public methods return copies, so callers cannot change the shared cache.

**Regression proof:** `tests/reporting-equivalence.test.ts` builds a deterministic synthetic dataset (seed 20261120) and compares the output with `tests/fixtures/reporting-golden.json`. The golden file was generated with the **original** code before any engine change.

- **Data:** 420 leads (including demo, archived and baseline leads, with confirmed and observed events), 260 income entries with payments, targets and an FX rate.
- **Compared:** dashboard for 3 ranges, weekly, monthly, platform, income, non-conversion, sources and people reports, follow-ups, and every lead type × {all, meta, google}.
- **Result:** identical.

**Not done:**

- Dashboard, weekly, monthly, income and the assistant still load the full engine.
- No SQL-side KPI aggregation. Moving formulas into SQL would need a second implementation of every money rule; it should be done one KPI at a time against the golden test.

## 7. Security changes

- **Rejected-row download:** `reports:view` → `imports:manage` (least privilege). It matches `/file`, the button is hidden from roles without the permission, and each download is audited inside the transaction.
- **Organisation filters:** the rejected and file routes filter by `organisation_id` in the query, in addition to RLS.
- **Template cache:** keyed `orgId:settingsHash`, so no organisation can be served another's workbook. Responses are `private`.
- **Paginated APIs:** `private, no-store`; cursors are validated (UUID and timestamp formats) before they reach SQL, which is parameterised.
- **DemoBanner:** reads the data mode through `withActiveOrganisationContextForRender`, so RLS applies and nothing is bypassed.
- **Branding:** uses the same verified render-scoped context. No cross-request caching of sessions, permissions or memberships was added.
- **Exports and imports:** hard limits stop memory exhaustion from oversized requests and ZIP bombs.
- **Unchanged:** Better Auth, MFA, CSRF and origin checks, permissions matrix, RLS policies and the Google OAuth policy (optional, explicit linking only, no sign-up through Google, MFA users refused on OAuth).

## 8. Benchmarks

Local machine, synthetic data, single run each. Opt-in benchmarks: `EXPORT_BENCH=1` and `IMPORT_BENCH=1`.

**Export workbook, 20 columns:**

| Rows | Time | Heap | File size |
|---|---|---|---|
| 1,000 | 851 ms | 30.3 MB | 123 KB |
| 10,000 | 4,389 ms | 103.5 MB | 1,197 KB |
| 50,000 | 19,158 ms | 164.6 MB | 6,049 KB |

**Import parse (xlsx), 12 columns:**

| Rows | Time | Unpacked size | Heap |
|---|---|---|---|
| 1,000 | 389 ms | 0.7 MB | — |
| 10,000 | 1,657 ms | 7.7 MB | 27 MB |
| 50,000 | 5,714 ms | 39.9 MB | 60 MB |
| 100,000 | 11,080 ms | 80.3 MB | 147 MB |

**ZIP bomb:** a real deflate archive that unpacks to more than the cap is rejected from the central directory alone, before any decompression (`tests/import-limits.test.ts`).

## 9. Before and after measurements

| Item | Before | After | How it was measured |
|---|---|---|---|
| Report figures | golden output | identical | `reporting-equivalence` test |
| Lead-module page data | all lead types + income + payments | one lead type, no money data | SQL in `load.ts`, covered by the equivalence test |
| Dashboard charts when "analysis" is hidden | computed | not computed | code path |
| `/api/template` repeat request | full workbook build | cache hit, or 304 with no body | `template-cache` test |
| Platform list APIs | full list | at most 100 rows per page | `api-pagination` test |
| Export of 50,000 rows | built: 19 s, 165 MB | 413 before loading | benchmark plus `export-limits` test |
| `next build` billing errors | 4 logged | 0 | build log |
| Redundant `router.refresh()` | 7 | 0 | code |
| Membership lookups for branding | 2 per render | 1 (render-scoped) | code |

**Not measured:** request timing and CPU on Vercel or Supabase. No production CPU improvement is claimed.

## 10. Exact test results

| Check | Command | Result |
|---|---|---|
| Typecheck | `pnpm typecheck` | exit 0, no errors |
| Lint | `pnpm lint` | exit 0, no errors |
| Unit and integration tests, real `drizzle/` migrations | `pnpm test --reporter=dot` | **76 files passed, 1 skipped; 765 tests passed, 21 skipped, 0 failed** (exit 0, 152.8 s) |
| Production build | `node scripts/with-env.mjs e2e pnpm exec next build` | exit 0; compiled in 62 s; TypeScript passed; 90/90 pages; no `headers()` prerender errors; `tsconfig.json` unchanged |
| E2E, solo | `pnpm exec playwright test e2e/organisation-workflows.spec.ts` | **2 passed** |
| E2E, combined | `pnpm exec playwright test e2e/dashboard.spec.ts e2e/organisation-workflows.spec.ts` | **4 passed** (5.0 m) |
| E2E, combined, real `drizzle/` migrations | Same as combined | Run 1: organisation-workflows 2 passed; `dashboard.spec.ts` test 1 hit its 180 s timeout and test 2 did not run (see section 11). Run 2: **4 passed** (7.1 m) |

**New and extended test files:**

| File | Tests |
|---|---|
| `reporting-equivalence` | 2 passed |
| `api-pagination` | 3 passed |
| `import-downloads` | 7 passed |
| `export-limits` | 6 passed, 1 skipped (benchmark) |
| `import-limits` | 5 passed, 1 skipped (benchmark) |
| `template-cache` | 4 passed |
| `demo-banner-context` | 4 passed |
| `team-management` | 30 passed (2 new paging tests) |

**What `import-downloads` covers:**

- administrator and MIS manager download both files, and the rejected-row download is audited
- employee and viewer (who has `reports:view`) are refused both downloads with 403, and nothing is audited
- signed-out visitor gets 401
- another organisation's batch returns 404, even for an administrator
- malformed id returns 400; unknown id returns 404

**Run order:** the build, the first E2E runs and one earlier suite run used a copy of the migrations without the then-broken 0046 (`MIGRATIONS_DIR`). The final suite run in the table used the real `drizzle/` folder after 0046 was fixed by its author.

## 11. Failed or skipped tests

**Failed:** none in the final runs.

**Earlier failures during this round, all fixed:**

- A golden mismatch caused by tie order. The cause was the query plan; fixed with deterministic `ORDER BY`.
- `organisation-workflows` failed 4 times while it was being rewritten:
  - The onboarding form is hidden once a user has an organisation.
  - The switcher was clicked during the streaming re-render.
  - The organisation page moved to tabs and an invite dialog.
  - A cell locator matched two cells.
- The first combined E2E run against the real migrations: `dashboard.spec.ts` › "Customize dashboard" timed out at 180 s. The trace shows every step passing. Signing in on the freshly started dev server took 143 s (cold Turbopack compile), so the time ran out during the post-reload check at 175.9 s. This is the known slow-machine timeout in CLAUDE.md, in another developer's spec. The second run passed 4/4. Consider a longer timeout or a warm-up for that spec.
- `demo-request.test.ts` (9 tests) failed only on the snapshot run, because it needs migration 0046. It passes on the real migrations.

**Skipped:**

- 21 Vitest tests and 1 file. Two are this round's opt-in benchmarks (`EXPORT_BENCH`, `IMPORT_BENCH`). The rest are existing conditional skips, such as real-Postgres RLS and billing tests, migration compatibility, release checks and Google OAuth tests that need configuration.
- `pnpm test:pg` was not run (CLAUDE.md: it wipes the QA database).
- The full Playwright suite was not run; only the two specs above.

## 12. Remaining blockers and open work

1. **Full-engine pages:** dashboard, weekly, monthly, income and the assistant still load every row for the organisation. This is the largest remaining CPU-per-request item. The next step is per-KPI SQL aggregation checked against the golden test.
2. **Platform SECURITY DEFINER functions** compute full lists in the database. The API pages them afterwards. Database-side limits need a reviewed additive migration.
3. **Imports are parsed twice** (analyse, then stage), and duplicate lookups are unchanged. Consider staging from the analysed result, or background processing.
4. **`organisation-client.tsx` and the users row helpers** still use raw `fetch`.
5. **Switcher "Create organisation"** goes to an onboarding page that redirects existing members (issue 16). This needs a product decision: a create dialog, or allowing the form for members.
6. **Real-Postgres verification** (roadmap phases 4–6 and this round's RLS paths) needs a disposable database.
7. **Vercel measurements** after deployment are needed before any CPU claim.
8. **Migrations 0035–0046** are not applied to any shared database yet. 0042–0046 belong to other work in progress. This round adds none.
9. **Google OAuth credentials** were shared in chat. Rotate the client secret in Google Cloud before production use.

## 13. Environment configuration

No new environment variables are introduced by this round. The limits are code constants (section 5).

**Vercel (Production and Preview):**

| Variable | Value / note |
|---|---|
| `BETTER_AUTH_URL` | `https://meptor-mis.vercel.app` (Production). Use the preview URL in Preview, or leave Google off there. |
| `BETTER_AUTH_SECRET` | Secret; unchanged |
| `DATABASE_URL`, `AUTH_DATABASE_URL` | Supabase pooled URLs; unchanged |
| `DATABASE_IDENTITY_HMAC_KEY` and key id | **Never change** (CLAUDE.md) |
| Storage and OpenRouter variables | Unchanged |
| `GOOGLE_CLIENT_ID` | From Google Cloud project `meptor-mis`; set by the owner |
| `GOOGLE_CLIENT_SECRET` | Secret; set by the owner (rotate first, see 12.9) |
| `NEXT_PUBLIC_GOOGLE_SIGNIN` | `true` to show the button. It is read at build time, so redeploy after setting it. |
| `API_BASE_URL`, `NEXT_PUBLIC_API_BASE_URL` | **Do not set.** Calls are same-origin. |
| `E2E_ALLOW_HTTP_CREATE_USER` | **Never set in production.** Test profiles only. |

**Local `.env.local`:**

- `BETTER_AUTH_URL=http://localhost:3010`, and run the dev server on port 3010.
- The same three Google variables.

**Google Cloud authorised redirect URIs:**

- `https://meptor-mis.vercel.app/api/auth/callback/google`
- `http://localhost:3010/api/auth/callback/google`
- Add a preview URL only if Google is enabled in Preview.

## 14. Deployment checklist

These steps are for the owner. None of them has been done.

1. **Commit:** review this round's files (section 3) separately from the other work in the tree. Commit from a clean worktree of the commit, never the shared main folder.
2. **Check:** on that worktree, run `pnpm typecheck && pnpm lint && pnpm test`. Run `pnpm test:pg` only against a disposable database.
3. **Migrations:** none from this round. If the commit includes 0042–0046 from the other work, review them first. The release order is: backup → build `--skip-domain` → migrate and grants → promote.
4. **Google:**
   - Rotate the client secret.
   - Set the Google variables and `BETTER_AUTH_URL` (section 13) in Vercel, then redeploy.
5. **Preview smoke test, sign-in:**
   - password sign-in, MFA sign-in and Google sign-in
   - unknown and unlinked Google accounts are refused
   - an MFA user is refused on OAuth
6. **Preview smoke test, data:**
   - dashboard with "analysis" shown and hidden
   - each lead-module page, follow-ups, weekly and monthly
   - check that the figures match Production before the change
7. **Preview smoke test, imports and exports:**
   - import an xlsx; download the rejected rows as admin, and confirm employees are refused
   - export leads and income with and without `from`/`to`, and check the 413 message on a large range
   - download the template twice; the second request should return 304
8. **Preview smoke test, administration:**
   - platform admin lists: "Load more" on organisations, subscriptions and invoices
   - organisation switch, invitations, the demo banner on a demo organisation
9. **Promote**, then repeat the smoke test. Compare 14–30 days of Vercel usage (invocations, Active CPU, duration by route) and Supabase `pg_stat_statements` before and after. Report a CPU change only from those figures.
