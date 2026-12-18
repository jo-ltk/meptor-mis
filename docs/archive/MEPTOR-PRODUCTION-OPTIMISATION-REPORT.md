# Meptor MIS: production optimisation and Google sign-in report

**Date:** 2026-12-12
**Branch:** `feature/marketing-site` (working tree; nothing committed)
**Status:** Implemented locally. No changes were made to production, Vercel, Supabase, DNS or billing.
**Inputs:** `MEPTOR-LOCKED-ROADMAP.md`, `MEPTOR-VERCEL-CPU-ROOT-CAUSE-REPORT-cline.md`, `MEPTOR-VERCEL-CPU-ROOT-CAUSE-REPORT-gtp .md`, plus a full read of the routes, auth, session and dashboard code.

> **Measured vs estimated.** Section 9 lists every test result exactly as the tools reported it. No timing or CPU figure in this report comes from a deployment. Query counts come from reading the code. **Vercel CPU usage has not been shown to fall.** That can only be shown with deployment usage data after release (section 12).

---

## 1. Original performance problems

| # | Problem | Evidence |
|---|---|---|
| 1 | The proxy runs on Node.js, and its old matcher matched public pages and static files. Each match is a billed Fluid invocation. | `src/proxy.ts`. The matcher fix was already in the working tree but not deployed. |
| 2 | The active organisation was resolved 6 or more times for each dashboard request: once each in `lookupUser`, `requirePage`, `reportContext`, the dashboard page, `NavForUser` and `UserMenu`. There was no memoisation. | `src/lib/organisation-context.ts:71` and its callers |
| 3 | `/api/assistant` loaded the full reporting engine, a read of the whole organisation dataset, **before** the greeting, help-guide and staging-mock branches. None of those branches use it. | `src/app/api/assistant/route.ts` (old line 85) |
| 4 | The OpenRouter client retried after its **own** 25 s or 60 s timeout. A stuck model could hold the function open for about twice the budget. | `src/lib/assistant/openrouter.ts` `post()` |
| 5 | About 20 `router.refresh()` calls came straight after a server action that already calls `revalidatePath`. Next re-renders the page in the action response, so each refresh renders it a second time. On the income page every render runs `loadEngine()`. | Next docs `revalidatePath.md`: "Server Functions: Updates the UI immediately" |
| 6 | The platform billing search pages sent a request on every keystroke, with no debounce and no abort. Responses could arrive out of order. | `admin/platform/billing/{invoices,subscriptions}/page.tsx` |
| 7 | The organisation switcher called `router.refresh()` and then `window.location.reload()`, so the refresh was wasted. | `src/components/organisation-switcher.tsx` |
| 8 | There was no API client layer. Every client component built its own `fetch` and error handling. | Inventory, section 2 |

## Baseline (before changes)

- **Authentication:** Better Auth 1.7.25 with email and password, public sign-up disabled. The admin plugin provides roles and bans. TOTP 2FA has lockout. Sessions live in PostgreSQL for 7 days and refresh daily. The session's `activeOrganisationId` is validated against `organisation_members` through `app_resolve_user_org` on every lookup. A Google button existed on `/login` as a placeholder only (`NEXT_PUBLIC_GOOGLE_SIGNIN`).
- **Proxy:** the working-tree matcher already excludes `/`, `/login*`, `/request-demo`, `/get-started`, `/setup`, `/api/auth`, `/api/storage/local`, `/api/webhooks/razorpay`, their RSC and segment forms, and static files. Protected pages, every other `/api` route and unknown paths still run it. This is **not deployed**.
- **Dashboard request:**
  - The layout renders sidebar, navigation, user menu, navbar, demo banner, branding and assistant as Suspense islands.
  - The page runs `reportContext` (settings, data mode, `loadEngine`, last imports), then onboarding state, modules, membership, preferences and licence.
- **Build and tests:**
  - The earlier report recorded 707 passing and 19 skipped Vitest tests.
  - At the start of this work there were no new failures in the files touched here.
- **API request and query counts per navigation:** not measurable without a browser HAR or database statement logging. None were invented.

## 2. API inventory and improvements

There are 38 route handlers under `src/app/api`. Every authenticated route calls `requirePermission`, `requireOrganisationPermission`, `requirePlatformAdmin` or `getCurrentUser`. The exceptions validate requests their own way:

- `/api/webhooks/razorpay`: HMAC signature plus event-id deduplication.
- `/api/storage/local` and `/api/storage/upload`: HMAC-signed tokens.
- `/api/demo-request`: public, but the proxy applies the cross-site check.

| Route | DB work | Cache-Control | Paging | Notes |
|---|---|---|---|---|
| `POST /api/assistant` | `loadEngine` + retrieve | no-store | n/a | **Fixed:** the engine now loads only on the data branch. **Fixed:** no retry after its own timeout. |
| `GET /api/exports/[report]` | weekly/monthly: `loadEngine`; leads, income, targets: unbounded selects | file | unbounded | 30 requests per 60 s per user and organisation. Builds the ExcelJS workbook after the transaction closes. *Remaining:* the income export reads all payments. |
| `GET /api/template` | config + settings | none | – | *Remaining:* rebuilds a workbook with about 1,000 rows of data validation on every request. |
| `GET /api/imports/[id]/rejected` | 3 queries, all rows | file | unbounded | *Remaining (security, not changed):* needs only `reports:view`, while `/file` needs `imports:manage`. Owner to decide. |
| `GET /api/platform/billing/{invoices,subscriptions,organisations}` | SECURITY DEFINER function | none | unbounded | **Fixed on the client:** debounced and aborted. *Remaining:* no server-side limit. |
| `GET /api/organisations/current/{members,invitations}` | unbounded join | none | unbounded | No client caller; the pages use keyset loaders. |
| `GET /api/organisations/current/billing/history` | 2 queries | none | keyset | OK |
| Business Development, PDF, branding, storage | small | private / no-store | – | OK |
| `/api/health*` | `SELECT 1` / none | none | – | OK |

**Client side:**

- No axios, SWR, TanStack Query, EventSource or polling anywhere.
- The only timers are the 15 s sidebar clock and the 300 ms live-search debounce; neither makes network calls.
- The assistant stream already uses an AbortController.

**Improvements made:**

- **New `src/lib/api-client.ts`:** a typed `apiRequest<T>()` / `apiUrl()` helper.
  - Same-origin `/api` only; absolute URLs are refused.
  - Errors come back as results (`{ ok, data }` or `{ ok: false, status, error }`); it never throws.
  - Supports AbortSignal, with `aborted: true` reported so callers can ignore it.
  - Sends JSON bodies and uses the same-origin credentials policy.
- **Platform invoices and subscriptions search:** now uses `apiRequest` with a 300 ms debounce and aborts the previous request, so a stale response can no longer overwrite a newer one.
- **Redundant `router.refresh()` removed** on the income page (7 call sites), where each extra render ran `loadEngine`.
  - Every income action already revalidates `/dashboard/income`.
  - The components are used only on that page (verified by grep).
- **Organisation switcher:** the wasted `router.refresh()` before `window.location.reload()` is gone.

**Deliberately not changed:**

- The `router.refresh()` calls in `leads-table.tsx`. The table also appears on the ads pages, which `updateRecruitmentLead` does not revalidate, so removing them would show stale data there.
- Refreshes after route-handler calls: `revalidatePath` inside a route handler does not refresh the client, so those refreshes are needed.

**API base URL:** none was added, and none is needed. The browser must call the same origin that served the page, because the session cookie (`SameSite=Lax`, HttpOnly), the proxy's Origin-based CSRF check and tenant isolation all depend on it. `.env.example` explains why `API_BASE_URL` and `NEXT_PUBLIC_API_BASE_URL` are absent. Route names are not secret, and hiding them is not a security measure.

## 3. Google OAuth migration

### Decision: Google is primary, password stays. Google-only was not adopted.

The request said to stop and explain if Google-only sign-in would lock users out or weaken security. Three findings in the installed Better Auth 1.7.25 source show it would:

1. **Lock-out.** Users are created by administrators with any email address. Nothing shows that every user has a Google account for that address, and production data was not examined. Removing passwords would lock out anyone without one, and would also remove the password-reset recovery path.
2. **2FA bypass.** The two-factor plugin only guards `/sign-in/email|username|phone-number` (`plugins/two-factor/index.mjs`). An OAuth callback creates a session without asking for the authenticator code.
3. **Unverified local emails.** `user.email_verified` defaults to `false`, and admin-created users are never verified. Linking a Google identity to an existing account by matching the email would mean trusting an address the app has never verified. One mistyped email would give a stranger access.

### What was implemented

| Requirement | How it is met |
|---|---|
| Uses the existing architecture | Better Auth `socialProviders.google`, registered only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set (`googleProviderConfig()` in `src/lib/auth.ts`). |
| No new users and no automatic admin rights | `disableSignUp: true`: an unknown Google account is refused with `signup_disabled`. Roles come only from the existing user and `organisation_members`. Google grants nothing. |
| Same email can't become two accounts | Account-linking settings:<br>• `disableImplicitLinking: true`: no linking by email when signing in<br>• `allowDifferentEmails: false`<br>• `trustedProviders: []`<br>Combined with `disableSignUp`, this means no duplicate user can ever be created. |
| Provider's verified-email status is required | Explicit linking (Account → Security → **Connect Google**, `authClient.linkSocial`) requires `email_verified` from Google, unless the provider is trusted, and none is. The Google email must also equal the account email. |
| Existing users, IDs and memberships kept | Linking adds one row to `account`. User IDs, sessions, memberships and roles are untouched. Nothing is migrated, and no schema change or migration was needed. |
| Reversible | **Disconnect Google** (`unlinkAccount`). Better Auth refuses to unlink the last sign-in method, and the password account remains. |
| MFA accounts | New `databaseHooks.session.create.before`: `refuseOAuthSessionForTwoFactorUser`.<br>• Covers the OAuth session paths: `/callback/*`, `/sign-in/social` (id-token sign-in), `/oauth2/*` and `/one-tap/callback`.<br>• Refuses the session when the user has 2FA turned on, with the code `two_factor_required`.<br>• On the security page, MFA users see an explanation instead of the Connect button. |
| Banned users | The existing admin-plugin session hook (`BANNED_USER`) also runs on OAuth sessions, and `lookupUser` still checks `banned`. |
| Session, roles and RLS | Unchanged. Better Auth still issues the session cookie. `getCurrentUser` → `resolveActiveOrganisation` → permissions, modules and licence → RLS context all run the same way. |
| Secure callbacks | `<BETTER_AUTH_URL>/api/auth/callback/google`.<br>• Better Auth protects the round trip with state and PKCE.<br>• `callbackURL` is the vetted `safeRedirectPath` destination.<br>• `errorCallbackURL` is `/login?next=…`.<br>• `/api/auth` is already outside the proxy and does its own validation. |
| Clear errors on `/login` | `googleErrorMessage()` covers each outcome: cancelled (`access_denied`), `account_not_linked` (with instructions to connect), `signup_disabled`, `two_factor_required`, `BANNED_USER`, `email_not_verified`, and a safe generic default. The page shows a fixed message for each code and never displays the raw query text. |
| Secrets | Server-only `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The only public variable is the existing boolean `NEXT_PUBLIC_GOOGLE_SIGNIN`, which shows or hides the button. `scripts/with-env.mjs` pins all three to empty strings in the isolated `e2e` and `pg` profiles, so production values from `.env.production.local` cannot leak into local builds. |

### Rollout steps for the owner

1. Create a Google OAuth client (type "Web application") with one redirect URI per environment.
2. Set the three variables in Vercel (Preview first) and redeploy. The login page is static, so the button flag is read at build time.
3. Ask users to sign in once with their password, then use Account → Security → **Connect Google**. After that, "Continue with Google" works for them.

**Option for the owner:** automatic linking by email, so users would not need step 3. This needs a deliberate decision first: either mark the existing users' emails as verified after confirming them, or set `requireLocalEmailVerified: false` and `disableImplicitLinking: false` and accept the mistyped-email risk described above. It was not done here.

## 4. Database optimisations

- **Render-scoped membership lookup:**
  - `resolveActiveOrganisationForRender` is `resolveActiveOrganisation` wrapped in React `cache()`.
  - `withActiveOrganisationContextForRender` is built on it.
  - Used by `lookupUser`, `requirePage`, `reportContext`, the dashboard page and the layout's `NavForUser` and `UserMenu`.
  - Server actions and route handlers still call the uncached function, so a membership change made earlier in the same request is always seen.
  - This follows the existing per-render `cache()` pattern in `modules/access.ts`, `licence/enforcement.ts` and `onboarding/access.ts`. The cache is never shared between requests or users.
- **Estimated effect (from reading the code, not measured):**
  - The six call sites above shared one `app_resolve_user_org` lookup per render pass. It is two when the session's stored organisation is empty or stale, because the first call is keyed by the stored id.
  - Before, there were 6 to 12 round trips.
  - The repository's staging notes record about 95 ms of cross-region round-trip time; that figure is context, not a measurement of this change.
  - `src/lib/session.ts` notes that React `cache()` did not dedupe across the layout and page render passes in production. If so, it is one lookup per pass.
- **Assistant:** greetings and help-guide answers now run **no** reporting queries. Before, every assistant request ran the full `loadEngine` batch read. The engine transaction still closes before any model call, so no connection is held during external I/O.
- No financial calculation, business rule, migration, index or RLS policy was changed.

## 5. Proxy and CPU optimisations

- **Matcher (P0):** the working-tree matcher was reviewed and kept as it is.
  - `tests/proxy-matcher.test.ts` passes. It covers public and static exclusion, RSC and segment forms, prefix boundaries, the 401 for APIs, the CSRF check on `/api/demo-request`, and unknown paths still being matched.
  - The production build confirms `/login` is still static (`○ /login`), so it is served from the CDN without the proxy.
- **Server work removed:**
  - the assistant engine load on non-data branches
  - a retry after a full timeout (up to 25 s or 60 s more)
  - duplicate membership lookups
  - redundant income re-renders
  - wasted switcher refreshes
  - keystroke-rate search requests
- **Unchanged for security:** proxy CSRF checks, session-cookie checks for protected routes, the server-side session, permissions, modules, licence, RLS, Razorpay signature checks and signed storage URLs.

## 6. Frontend improvements

- Debounced, abortable search on the platform invoices and subscriptions pages.
- Fewer duplicate RSC renders after income mutations, and after organisation switches.
- On the login page, the Google button shows a busy state and gives plain-language errors.
- No redesign or global restyling. The new security card reuses the existing shadcn Card and Alert components.

## 7. Files changed

| File | Change |
|---|---|
| `src/lib/auth.ts` | Google provider (env-gated), account-linking policy, OAuth 2FA session guard, exported helpers |
| `src/lib/auth-adapter.ts` | `signInWithGoogle()`, `googleErrorMessage()` |
| `src/components/auth/LoginForm.tsx` | Real Google sign-in; shows Google error codes |
| `src/app/(app)/dashboard/account/security/page.tsx` | Google connection card (only when configured; hidden during role preview) |
| `src/app/(app)/dashboard/account/security/google-connection.tsx` | **New:** connect and disconnect Google |
| `src/lib/organisation-context.ts` | `resolveActiveOrganisationForRender`, `withActiveOrganisationContextForRender` |
| `src/lib/session.ts`, `src/lib/page-context.ts`, `src/app/(app)/dashboard/layout.tsx`, `src/app/(app)/dashboard/page.tsx` | Use the render-scoped lookup |
| `src/app/api/assistant/route.ts` | Lazy engine load |
| `src/lib/assistant/openrouter.ts` | No retry after its own timeout |
| `src/lib/api-client.ts` | **New:** typed same-origin API client |
| `src/app/(app)/dashboard/admin/platform/billing/{invoices,subscriptions}/page.tsx` | Debounced, abortable search through the API client |
| `src/app/(app)/dashboard/income/income-client.tsx`, `income-extras-client.tsx` | Redundant refreshes removed |
| `src/components/organisation-switcher.tsx` | Redundant refresh removed |
| `.env.example` | Google variables, callback URLs, API base URL guidance |
| `scripts/with-env.mjs` | Google variables pinned empty in isolated profiles |
| `tests/google-oauth.test.ts` | **New:** 6 tests |
| `tests/request-optimisation.test.ts` | **New:** 6 tests |
| `tests/assistant.test.ts` | +1 test: greetings and guide answers load no organisation data |
| `tests/modules-enforcement.test.ts`, `tests/onboarding.test.ts` | Mocks gained the new `resolveActiveOrganisationForRender` export |

Other people's uncommitted work in this tree was left as it was. Edits to already-modified files (`auth.ts`, `session.ts`, the dashboard layout and page) changed only the lines listed above.

## 8. Environment variables

The variables below are new or documented by this work. The full list is in `.env.example` and `docs/PRODUCTION_ENVIRONMENT_VARIABLES.md`.

| Variable | Scope | Purpose |
|---|---|---|
| `GOOGLE_CLIENT_ID` | server | Google OAuth client id. Optional. |
| `GOOGLE_CLIENT_SECRET` | server, **secret** | Google OAuth client secret. Optional. Both must be set to enable Google. |
| `NEXT_PUBLIC_GOOGLE_SIGNIN` | public, build time | `true` shows the button. Set it together with the two variables above and redeploy. |
| Callback URL | Google Console | `<BETTER_AUTH_URL>/api/auth/callback/google` for each environment |
| `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET` | server | Unchanged; the callback origin derives from `BETTER_AUTH_URL` |
| `DATABASE_URL`, `AUTH_DATABASE_URL`, storage, OpenRouter | server | Unchanged |
| `API_BASE_URL`, `NEXT_PUBLIC_API_BASE_URL` | — | **Not used.** Same-origin by design (section 2). |

## 9. Tests executed and exact results

| Check | Command | Result |
|---|---|---|
| TypeScript | `pnpm typecheck` | Pass, no errors (after one fix: `unlinkAccount` takes the account row `accountId` in 1.7.25) |
| ESLint | `pnpm lint` | Pass, exit 0, no output |
| Targeted tests | `vitest run tests/google-oauth.test.ts tests/request-optimisation.test.ts tests/proxy-matcher.test.ts tests/assistant.test.ts` | 4 files, **129 passed** |
| Full unit and integration suite (in-memory PGlite; no shared database) | `pnpm test` | First run: 25 failed in `modules-enforcement` and `onboarding`, caused by this change (their module mocks lacked the new export). After updating the mocks: **67 files passed, 1 skipped; 720 tests passed, 19 skipped, 0 failed.** |
| Production build (isolated `e2e` profile, throw-away database, production variables pinned empty) | `node scripts/with-env.mjs e2e pnpm exec next build` | **Exit 0**, compiled in 25.5 s, 89/89 static pages. `/login` static; `/dashboard/account/security` dynamic. `tsconfig.json` unchanged. |
| E2E | `playwright test e2e/dashboard.spec.ts e2e/organisation-workflows.spec.ts` | **3 passed, 1 failed.** Both dashboard tests passed; they sign in through the changed `/login` password form, then render and customise the dashboard. Details of the failure follow this table. |
| Real-Postgres suites (`pnpm test:pg`, `test:e2e:pg`) | — | **Not run.** `test:pg` wipes the QA staging database. |
| Performance (k6 or synthetic load) | — | **Not run.** There are no p50/p95 figures. |

**The failing E2E test (`organisation-workflows` "create, switch, settings, invitations"):**

- **In the combined run:** the dashboard spec had already used `/setup`, so this test fell back to a hard-coded `e2e-admin@example.com` that does not exist. The server logged `[auth] User not found`.
- **Run alone:** it fails earlier, at `/setup`. The setup token field was empty ("Enter the setup token"): the test typed into it before the dev-compiled page hydrated.
- **Assessment:** both failures happen before or outside the code changed here. `/setup` was not modified. Treat it as a pre-existing test-order and hydration-timing problem, not a verified pass.

**What was not tested live:** a real Google round trip, which needs Google credentials. Session expiry and organisation switching with Google were not exercised in a browser. Organisation switching is covered by the existing unit tests, and the solo E2E run did not reach that step.

## 10. Before and after measurements

| Metric | Before | After | Basis |
|---|---|---|---|
| Membership lookups on a dashboard render (the six converted call sites) | 6 (each 1–2 SQL calls) | 1 shared (2 if the session's stored organisation is empty or stale) | **Estimated** from code reading |
| Reporting-engine loads for an assistant greeting or guide answer | 1 full `loadEngine` | 0 | **Measured by test:** a user with no organisation now gets the greeting; the old code would have thrown first |
| OpenRouter calls after a client-side timeout | 2 (up to 2× 25 s or 60 s) | 1 | **Measured by test** (`request-optimisation.test.ts`) |
| Retry on a quick 429 or 504 | 1 retry | 1 retry (unchanged) | Measured by test |
| Server renders per income mutation | 2 (action plus refresh) | 1 | **Estimated** from the Next docs and code |
| Search requests while typing a 10-letter query | 10, unordered | 1 after a 300 ms pause; older ones aborted | **Estimated** from code |
| Proxy invocations for `/`, `/login*` and static files | matched (old deployed matcher) | not matched | Verified by matcher tests. Real savings need Vercel data. |
| Dashboard p50/p95, response sizes, Vercel CPU | unknown | unknown | **Not measured** |

## 11. Remaining issues (found, not fixed)

1. **The dashboard and lead-module pages still load the whole reporting engine.** `loadEngine()` has no row limit, the lead pages load every lead type, and hidden widgets are still computed. Splitting the engine per widget is the largest remaining CPU-per-request opportunity, but it needs careful financial regression tests.
2. **`getActiveBranding` resolves the membership twice per render.** It could use the render-scoped lookup.
3. **The full engine is reloaded after `revalidatePath("/dashboard","layout")` on many mutations**, which invalidates every report page.
4. **Exports:** the income export reads all payments and user emails. Lead, target and balance exports are unbounded. Streaming the workbooks would help.
5. **`/api/template` rebuilds a heavy workbook on every request.** It could be cached per organisation and settings version.
6. **Imports:** settings allow up to 50 MB or 100,000 rows. Consider enforcing a lower effective limit, or processing in chunks or the background.
7. **Platform billing and organisation list APIs have no server-side limit.** Members and invitations GET are also unbounded, but have no client caller.
8. **Security, owner decision:** `/api/imports/[id]/rejected` needs only `reports:view` but returns raw rejected rows, while `/file` needs `imports:manage`.
9. **Possible bug:** `DemoBanner` calls `getDataMode()` outside a verified organisation context. Under RLS it may read no rows, so the demo banner may never show. Needs checking on the demo profile.
10. **Build log:** four billing GET routes log "`headers()` rejects when the prerender is complete" during `next build`. This is pre-existing and should be checked: those routes should be dynamic.
11. **E2E:** `organisation-workflows.spec.ts` depends on spec order and fills `/setup` before hydration (section 9).
12. **`router.refresh()` after server actions elsewhere** (settings, branding, modules, licence, users, imports, leads): each needs checking against the paths its action revalidates. The leads table must keep its refresh while the ads pages are not revalidated.
13. **API-client adoption:** only the two search pages use `api-client.ts` so far. Move the other client `fetch` callers to it gradually (admin billing, integrations, organisation client, switcher, users, invitations).
14. **Real-Postgres runs** for roadmap phases 4–6 are still pending, as the roadmap notes.

## 12. Production deployment checklist

These steps are for the owner. Nothing here has been done.

1. Review and commit from a clean worktree of a commit, never the shared main folder (CLAUDE.md).
2. Run `pnpm typecheck && pnpm lint && pnpm test` on that commit. Run `pnpm test:pg` against the disposable test database only.
3. No migration in this change. The release order is still: backup → build `--skip-domain` → migrate and grants → promote.
4. Google, optional:
   - Create the OAuth client.
   - Add the callback URL for each environment.
   - Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `NEXT_PUBLIC_GOOGLE_SIGNIN=true` in **Preview** first, then redeploy.
5. Preview smoke test:
   - password sign-in, MFA sign-in, sign-out
   - Connect Google, then Google sign-in
   - Google sign-in for an unlinked user (expect `account_not_linked`), an unknown user (expect `signup_disabled`) and an MFA user (expect `two_factor_required`)
   - cancelling at Google
   - organisation switch, dashboard, weekly and monthly pages, income mutation, assistant greeting and data question, one import and one export
6. Proxy smoke test: `/`, `/login`, static assets and `.rsc` navigation load correctly; `/dashboard` without a cookie redirects to `/login`; `/api/*` without a cookie returns 401; a cross-site POST to `/api/demo-request` returns 403.
7. Promote to Production, then repeat the smoke test with the production callback URL.
8. **Measure:** export 14–30 days of Vercel usage before and after (invocations, Active CPU, duration, by route and proxy). Compare with Supabase `pg_stat_statements`. Only then report a CPU change.
