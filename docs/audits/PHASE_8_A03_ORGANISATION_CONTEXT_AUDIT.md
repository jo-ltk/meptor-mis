# Phase 8 — A-03 Organisation-Context / RLS Audit (corrective pass)

- Branch: `feature/phase-8-production-readiness`
- Status: **No commits, no pushes, no deployment.** All edits are uncommitted working-tree changes.
- Production runtime role: `meptor_app` (non-owner, no `BYPASSRLS`). `DATABASE_MIGRATION_URL` (owner `meptor_migrator`) must NOT be on the web server. `AUTH_DATABASE_URL` = `meptor_auth` for Better-Auth tables.
- Earlier A-02 pooling decision retained: session-pooler/Postgres.js; pool cap `min(requested,3)`, `1` on Vercel. No transaction-pooler (port 6543) switch.

---

## 1. Context model (as verified in code + migrations)

`getDb()` (`src/db/index.ts`) returns the **scoped transaction** inside `withUserContext` / `withScopedTransaction`, otherwise the root DB. `getDb()` being called inside a library is **not** sufficient; the caller must run inside a **verified** `withUserContext(userId, orgId, …)` / `withOrganisationContext(userId, orgId, …)`.

Org context is a server-signed short-lived JWT in transaction-local `app.identity_token`. `app_current_org_id()` (migration `0020`, `SECURITY DEFINER`) returns an org id only when `app_verified_claims()` verifies signature/iss/aud/sub/iat/exp, the user is not banned, the `org_id` claim names an org, **membership exists**, and the org is `active`. There is no app-supplied org-id fallback (removed in `0021`).

### `src/lib/organisation-context.ts`
- `resolveActiveOrganisation` / `validateOrganisationMembership` / `listUserOrganisations` verify membership. Membership resolution uses `app_resolve_user_org` (`SECURITY DEFINER`), independent of tenant RLS.
- `withOrganisationContext(userId, orgId, fn)` = `validateOrganisationMembership(...)` then `withUserContext(userId, orgId, fn)`. **It does not itself open a DB call before context**; `requireOrganisationPermission` (`src/lib/organisation-permissions.ts`) validates permission but **does not open context**.
- `withActiveOrganisationContext(userId, sessionActiveOrg, fn)` resolves active org then `withUserContext`.

### `requireOrganisationPermission` does not open context
`requireOrganisationPermission(...)` (`src/lib/organisation-permissions.ts`) returns `{ user, membership }`. Callers that then hit tenant tables must wrap in `withOrganisationContext(user.id, membership.organisationId, …)`. Many org routes do this; the gaps below did not.

---

## 2. What was fixed (uncommitted)

### Confirmed A-03 context gaps — now wrapped in verified org context
1. **`src/app/api/organisations/current/integrations/route.ts`** — `listOrganisationIntegrations`, `upsertOrganisationIntegration` now run inside `withOrganisationContext(user.id, membership.organisationId, …)`. `GET` uses `org:settings:manage`. Also captured a narrowed `provider` local so `isIntegrationProvider` narrowing survives the wrapper.
2. **`src/app/api/organisations/current/integrations/[provider]/route.ts`** — `deleteOrganisationIntegration` now runs inside `withOrganisationContext`.
3. **`src/app/api/organisations/current/billing/subscription/route.ts`** — `GET` now reads `getActiveSubscription` + `getSubscriptionStatus` inside `withOrganisationContext`. `POST`/`cancel`/`create` go through `cancelSubscription`/`createSubscription`, which now open verified contexts (below). Platform-admin separation unaffected (no platform-admin usage here).
4. **`src/lib/billing/subscriptions.ts`** (`createSubscription`, `cancelSubscription`):
   - `subscription_plans` (`getPlanByCode`) read **outside** a tenant context (platform-global, not RLS).
   - billing-customer get-or-create runs inside `withOrganisationContext`.
   - provider network calls (`adapter.createSubscription`, `adapter.cancelSubscription`) run **outside** any DB transaction.
   - tenant DB writes (`organisation_subscriptions`, `organisation_entitlements`, `billing_events`, cancel updates) run **atomically inside `withOrganisationContext`** on the **same scoped tx** returned by `getDb()`, with `organisationId` set on inserts.
   - requires `user` (no silent `user?.id` for attribution).
   - Removed dead imports (`requirePlatformAdmin`, `subscriptionPlans`, `billingInvoices`, `billingPayments`, `desc`).
5. **`src/lib/organisation-context.ts` `createOrganisationForUser`** — no longer does direct `insert` into `organisations` / `organisation_members` / `organisation_settings` (no app `INSERT` policy). Uses new `SECURITY DEFINER` `public.app_create_organisation(user_id, name, slug)`. `OrganisationConflictError` maps unique-violation `23505`, now correctly unwrapped from Drizzle `DrizzleQueryError.cause.code`. `isDefault` returned by the function. Slug is normalised + regex-validated. `organisation_settings` defaults created by DB defaults (currency INR, fiscal 4, live, ai on).
6. **`src/lib/organisation-context.ts` `switchActiveOrganisation`** and session update in `createOrganisationForUser`, **and `src/app/api/organisations/invitations/accept/route.ts`** — `session` table updates now use `getAuthDb()` (`meptor_auth`), not `meptor_app`. `meptor_app` has no `meptor_app` policy on `session`.
7. **`src/app/api/organisations/invitations/accept/route.ts`** (invitation acceptance) — was reading/updating `organisation_invitations` and inserting `organisation_members` with no identity token and no context; `organisation_invitations` has restrictive + permissive tenant RLS and `organisation_members` has no app `INSERT`. Now:
   - token is SHA-256 hashed in-app; **no caller-supplied organisation id**;
   - new `SECURITY DEFINER` `public.app_accept_invitation(user_id, token_hash)`:
     - verifies signed-in user exists + not banned; email matches invitation (case-insensitive);
     - atomically claims a `pending`, unexpired invitation (`UPDATE … WHERE … RETURNING`), single-concurrent-winner;
     - inserts `organisation_members` (no `ON CONFLICT` column list; `IF NOT EXISTS` guard) with role from the invitation;
     - returns `(organisation_id, role)`; empty result ⇒ invalid/expired/already-used/wrong-email;
   - active org is switched via `meptor_auth`; `audit(...)` runs in its own verified context and is best-effort.
   - Authn still required (`getCurrentUser`); email match + token + pending + unexpired enforced in SQL. The invitation token remains the shared secret; "already used" and "wrong account" both return no row.

### New privileged boundaries (migrations; require migration-role application)
- **`drizzle/0026_organisation_onboarding_functions.sql`** — `app_create_organisation`, `app_accept_invitation`. `SECURITY DEFINER`, `search_path=public`, `REVOKE … FROM PUBLIC`, `GRANT EXECUTE TO meptor_app`. Owner = migration role. **No caller-controlled org id for acceptance.** These cross tenant RLS only for the minimal verified operations; runtime role cannot otherwise read/write those tables.
- **`drizzle/0027_organisation_integrations_permissive_rls.sql`** — `organisation_integrations` had only a `RESTRICTIVE` policy (`0023`); in PostgreSQL restrictive-only ⇒ default-deny. Added `PERMISSIVE` `organisation_integrations_tenant_access`, effective rule = `organisation_id = app_current_org_id()`. Restrictive tenant policy retained. (Same pattern as `0024` for `organisation_invitations`.)
- `drizzle/meta/_journal.json`: added `0026`, `0027`. No snapshot synthesis; drizzle reconstructs from SQL (migration test verifies journal/SQL/applied agree).

### Previously applied (this branch, prior steps; retained)
- `withOrganisationContext` wrapping for `src/app/api/organisations/current/members/route.ts`, `members/[memberId]/route.ts`, `current/invitations/[invitationId]/route.ts`, `current/billing/history/route.ts`; removed unused `NextRequest`.
- Import fix: `src/app/api/imports/[id]/rejected/route.ts` resolves active org + `withUserContext` (org-scoped); `src/app/(app)/imports/actions.ts saveValueMappings` uses `requireCurrentOrgId()` and sets `organisationId` on `stageAliases` + `sourceAliases` inserts.

---

## 3. File-by-file classification (tenant-owned vs platform-global vs privileged)

### Tenant-owned (RLS `organisation_id = app_current_org_id()`; require verified context; org id set on inserts)
- `organisation_settings`, `organisation_members`, `organisation_invitations` (created `0022`, permissive `0024`), `organisation_integrations` (`0023` + `0027`).
- Billing tenant tables (`0025`, permissive `FOR ALL TO meptor_app` + tenant `USING`/`WITH CHECK`): `organisation_subscriptions`, `subscription_items` (via subscription→org), `billing_customers`, `billing_invoices`, `billing_payments`, `organisation_entitlements`, `usage_records`.
- `subscription_items` policy resolves org through `organisation_subscriptions`.
- `src/lib/integrations.ts` `listOrganisationIntegrations` / `upsertOrganisationIntegration` / `deleteOrganisationIntegration` — **tenant-owned**; reads org-scoped + `organisationId` on insert; secrets encrypted at rest, only `secret_hint` returned; `updated_by_user_id` set; `delete` returns existence; inside context only.
- `src/lib/billing/subscriptions.ts` `getActiveSubscription`, `getSubscriptionStatus`, `createSubscription`, `cancelSubscription`, `getOrCreateBillingCustomer`, `updateEntitlements` — tenant-owned; must be inside context.
- `src/lib/billing/entitlements.ts` `getEntitlement` — reads `organisation_entitlements` + `organisation_subscriptions`; tenant-owned; **caller must be inside verified context**.
- `src/app/api/organisations/current/{members,invitations,integrations,billing}` routes; `src/app/(app)/business-development` + `src/lib/business-development/*` (tenant RLS + explicit `organisation_id`, verified permission + `withUserContext`); `src/lib/audit.ts`; `src/lib/organisation-permissions.ts`.
- **`organisations`** — has RLS; `app_current_org_id()` verifies active membership; org creation via `app_create_organisation`. No app `INSERT` policy.
- **`session` / `account` / `verification` / `user`** — Better-Auth; `meptor_app` has no policy on `session`; `meptor_auth` full access. We never use `meptor_app` for `session`.
- **`organisation_members`** — `meptor_app` has self-`SELECT` only; no `INSERT`. App `INSERT` only via `app_create_organisation` / `app_accept_invitation`.

### Platform-global (no RLS; reads allowed; privileged writes for platform admins)
- `src/lib/billing/plans.ts` `listActivePlans`, `getPlanByCode`, `getPlanById`, `upsertPlan` (`subscription_plans`). `listActivePlans`/`getPlanByCode` read-only; `upsertPlan` must be platform-admin. The `/api/organisations/current/billing/plans` route only resolves active org (membership check) then `listActivePlans`.
- `subscription_plans` read **not** inside tenant context.
- `billing_events` (no RLS audit log; sets `organisationId` but no tenant filter), `billing_webhook_events` (no RLS; provider-level dedup).
- `organisation_members` reads for membership via `app_resolve_user_org`.
- `public.app_current_org_id`, `app_verified_claims`, `app_resolve_user_org`, `app_user_id`, `app_user_role`, `app_hmac_sha256`, `app_accept_invitation`, `app_create_organisation`.
- Platform-admin separation `src/lib/platform-admin.ts`: org owner/admin is **not** platform admin; `isPlatformAdmin` = `role==="admin"` + `PLATFORM_ADMIN_EMAILS` allowlist; `requirePlatformAdmin`. Not conflated with org roles. `createSubscription` no longer pulls `requirePlatformAdmin`.

### Privileged / dedicated-role
- Migration-role-owned `SECURITY DEFINER` functions above; `meptor_auth`; `getAuthDb()`.
- `src/db/bootstrap.ts` uses `withOwnerDb` (owner `DATABASE_MIGRATION_URL`) **only** for migration/seed, never returns a privileged handle to request code; `runtimeBootstrapEnabled` keeps runtime from seeding; `withOwnerDb` doesn't run if no migration URL.
- `src/app/setup/actions.ts` uses `getAuthDb()` only to count `user`.
- `src/lib/billing/webhook-processor.ts` — **see remaining gap** below.
- `src/app/api/health/ready` — `getDb().execute(SELECT 1)`, no tenant data. `src/app/api/platform/*` — platform-admin, separate.

---

## 4. Remaining confirmed gap (NOT fixed — documented per instructions)

**Razorpay webhook cross-org write path.**
`src/app/api/webhooks/razorpay/route.ts` → `processRazorpayWebhookEvent(getDb(), …)` uses `meptor_app` with **no verified tenant context**. It reads `organisation_subscriptions` by `providerSubscriptionId` and inserts `billing_invoices` / `billing_payments` / `organisation_*`. Under real `meptor_app` + RLS these reads return 0 rows and writes are denied, and there is no `SECURITY DEFINER` webhook boundary or dedicated privileged role on the server (`DATABASE_MIGRATION_URL` is forbidden on the web server).

The existing PG test `tests/pg/billing-rls.pg.test.ts` proves webhook handling **as the owner role** (`drizzle(owner, …)`), and proves `meptor_app` reads **0 rows / 0 updates without context**. It does **not** prove the webhook works under `meptor_app`. Therefore billing tenant tables are correctly isolated for app users, but **webhook-driven billing updates are not reliable in production under `meptor_app`**.

**Confirmed; not fixed here.** Minimal remediation (needs its own migration + tests, out of A-03 scope):
- a `SECURITY DEFINER` webhook-apply function that, given a verified `providerSubscriptionId`, resolves the org internally and applies a validated state transition atomically; or
- a dedicated `meptor_webhook` role with a narrowly-scoped `SECURITY DEFINER` path; never owner on the web server.
- add a PG test calling `processRazorpayWebhookEvent` with the **app** role.

### Remaining confirmed gap: platform-admin / platform-billing privileged reads (NOT fixed)
**`src/lib/platform-admin.ts`** (`listPlatformOrganisations`, `updatePlatformOrganisationStatus`, restricted `isPlatformAdmin` + `requirePlatformAdmin`) and **`src/app/api/platform/billing/{overview,subscriptions,invoices}/route.ts`** call `getDb()` (`meptor_app`) with **no verified context** to read `organisations` + tenant-owned billing tables **cross-org** and to update `organisations.status`.

RLS makes this non-functional/unsafe on production `meptor_app`:
- `organisations` has only `organisations_member_select` (`app_verified_claims()->>sub`); **no app `INSERT`/`UPDATE`**; without a token/membership, **0 rows**.
- `organisation_subscriptions` / `billing_invoices` / `billing_payments` require `app_current_org_id()`; no ctx => **0 rows**. `billing_events` is no-RLS.
- `updatePlatformOrganisationStatus` `UPDATE organisations` has **no app `UPDATE` policy**.

**Platform admin is separated from org role** (`role===admin` + `PLATFORM_ADMIN_EMAILS`; org owner/admin is NOT platform admin) but that app-layer check does **not** grant DB access. **Confirmed by inspection; not verified on real `meptor_app` PG; not fixed.** Remediation: dedicated `meptor_platform` role or `SECURITY DEFINER` platform functions; keep `DATABASE_MIGRATION_URL` off the web server; add PG tests under `meptor_app`. `subscription_plans` is platform-global read; `subscription_plans` writes already `requirePlatformAdmin`.

### Notes on other reviewed paths
- **Business Development** (`src/lib/business-development/service.ts`, `src/app/(app)/business-development/actions.ts`, `src/lib/business-development/permissions.ts`): a `bd()` wrapper runs each op in `withUserContext`; verified org (`getCurrentOrgId` + `requirePermission`); every tenant insert carries `organisation_id`; `audit` uses same tx; RLS + app-layer permission; no platform-admin leakage. No confirmed gap.
- **`src/lib/integrations.ts` `resolveSecret`/`getProviderSecret`** uses `getCurrentOrgId` + RLS; secrets never returned.
- **`src/lib/page-context.ts`** `withActiveOrganisationContext`. **`src/lib/audit.ts`** uses provided tx or opens `withActiveOrganisationContext`; `organisationId` falls back to `getCurrentOrgId()`.
- `getDb()` outside context in `src/app/api/organisations/route.ts` is inside `withOrganisationContext` / verified user; org list uses `listUserOrganisations`. `src/app/(app)/...` page `getDb()` calls are inside `withActiveOrganisationContext`.

---

## 5. Regression tests added (uncommitted)
- `tests/pg/onboarding.suite.ts` (in `tests/pg/suite.pg.test.ts`), runtime role:
  - runtime role can't insert tenant org without context;
  - `app_create_organisation` creates org + owner + settings;
  - `app_accept_invitation` email-checked + atomic; wrong account returns 0; replay returns 0; used invitation can't be reaccepted;
  - `organisation_integrations` hidden without context, visible + insertable inside verified context.
- `tests/pg/m25-organisation-invitations-rbac.pg.test.ts` reworked role-correctly (auth role seeding; verified-context reads; owner-role setup writes; key `v1` registered; still asserts duplicate-slug `OrganisationConflictError`, membership/active-org rejection, invitation RLS isolation). Assertions not weakened.
- `tests/pg/m26-platform-integrations.pg.test.ts` reworked role-correctly; **integration CRUD now inside `withOrganisationContext`**; still asserts cross-tenant isolation + no raw secret; key `v1` registered.
- `tests/pg/rehearsal.suite.ts` pending-migration list extended with `0026`, `0027`.

---

## 6. Regression evidence (actual output)

All run on this machine; Windows PowerShell emits a benign Vite `configLoader: 'native'` warning (stderr); `VITE_CONFIG_NATIVE_IGNORE_WARNING=true` silences it. No tests were skipped to hide failures.

1. **Import integration:** `vitest run tests/import.integration.test.ts tests/client-import.integration.test.ts` → **2 passed, 29 tests**.
2. **Billing:** `vitest run tests/billing` → **3 passed + 1 skipped file, 20 passed + 19 skipped**. (`tests/billing-rls.test.ts` is `describe.skip` template, 19 skipped; real PG evidence in `tests/pg/billing-rls.pg.test.ts`.)
3. **Organisation access:** `vitest run tests/organisation-access.test.ts` → **1 passed, 5**. (`tests/platform-integrations.test.ts` separately **1 passed, 3**.)
4. **Full unit:** `pnpm test` → **40 passed + 1 skipped file, 379 passed + 19 skipped (398)**.
5. **Full PostgreSQL:** `node scripts/with-env.mjs pg pnpm exec vitest run --config vitest.pg.config.ts` (guarded disposable `meptor_mis_test`, `meptor_migrator`/`meptor_app`/`meptor_auth`, no bypass) → **9 passed files, 160 passed**. Includes `migrationSuite`, new `onboardingSuite`, `rehearsalSuite`, `rlsSuite`, `m25`, `m26`, `m22`, `m24`, `m21`, `m23`, `billing-rls.pg`, `connection-cap`.
6. **Billing RLS PG:** `… vitest run --config vitest.pg.config.ts tests/pg/billing-rls.pg.test.ts` → **1 passed, 8**. (`meptor_app` not superuser/no bypass; no-context 0 rows; org isolation; cross-org update/delete 0; webhook dedup **as owner**; payment/invoice mapping **as owner**.)
7. **TypeScript:** `pnpm exec tsc --noEmit` → exit 0.
8. **ESLint:** `pnpm exec eslint .` → **0 errors, 42 pre-existing warnings**; no warnings in changed files. (Removed temp `zz_probe.cjs`; removed unused `getDb`.)
9. **Production build:** `pnpm build` → success (app router list; no deploy). 
10. **E2E:** `pnpm test:e2e` → **19 passed, 4 skipped, 1 failed, 8 did not run (max-failures=1)**.
    - Passed includes `e2e/organisation-workflows.spec.ts` multi-org onboarding/switching/invitation + unauthenticated-redirect. The `e2e/mis.spec.ts` viewer-invitation test in the same file is in the **did-not-run** group (max-failures=1 after the unrelated failure at line 227); not claimed.
    - **Failed (pre-existing, unrelated to A-03, unmodified dirty file):** `e2e/mis.spec.ts:227 Recruitment CRUD persists…` — 240s timeout; `incomeXlsx.body()` throws "Response has been disposed" at `e2e/mis.spec.ts:286`. Not an organisation-context/RLS issue; `e2e/mis.spec.ts` has uncommitted user changes we preserved.
    - **8 did not run** because Playwright `maxFailures: 1`. A standalone re-run of just that test starts from a fresh PGlite DB and fails earlier at `login` `waitForURL` (it depends on preceding suite setup), confirming it's not an A-03 regression.
- **Not claimed:** live Supabase/Vercel `DATABASE_URL`, pooler mode `session`/`transaction`, `pool_size`, `max_connections`, real `DATABASE_IDENTITY_KEY_ID`, `DATABASE_IDENTITY_HMAC_KEY` registration in production `identity_verification_keys`, real `meptor_app` end-to-end, or production webhook behavior.

---

## 7. Vercel preview blockers (no deploy performed)

**CLI/auth (read-only verified):**
- Vercel CLI `66.5.0 (native)`. `vercel whoami` → `joeltk6094`; `vercel whoami --json` → email `joelthomas6094@gmail.com`, `plan: hobby`, `role: OWNER`, team `joels-projects-c6198d5d` ("Joel's projects"), `linkedProject` `meptor-mis`. 
- Project **`meptor-mis`** is linked via `.vercel/project.json` (`projectName=meptor-mis`, `orgId`/`projectId` present) and owned by team `joels-projects-c6198d5d`. `vercel project ls` lists `meptor-mis`. 
- **Plan = Hobby.** Not auto-upgraded; no plan change attempted. 
- **Local git author** `Joel Thomas <joelthomas6094@gmail.com>` on `feature/phase-8-production-readiness`. This email **matches** the Vercel account email `joelthomas6094@gmail.com` from `vercel whoami --json`. **We did not and will not spoof authorship.**

**Not verified (requires human, no push/deploy here):** that the commit-author email is registered/linked to a Vercel team member, Git-provider account linkage for this repo, branch-protection/preview permissions, any `VERCEL_TOKEN`/OIDC, and Hobby-plan preview restrictions (e.g. previews on a private repo, commercial-use policy). We did not query Vercel account security settings or repo Git integration, and did not run `vercel deploy`.

**What a human must do to get a preview (not done):**
1. `vercel login` as an owner/member of team `joels-projects-c6198d5d`; confirm `meptor-mis` link (`vercel link` to that team/project). 
2. Ensure the git commit author email (here `joelthomas6094@gmail.com`) is **linked to a Vercel team member** (Vercel account email or "Git author email"); **do not rewrite/spoof** `git config user.name/email`. 
3. Apply migrations `0026`, `0027` (and earlier `0017–0025`) to the target DB as `meptor_migrator`, then re-run `docs/production/03-grants-after-migration.sql`. 
4. Confirm production env on `meptor-mis`: `DATABASE_URL` = `meptor_app` **session pooler** (not port 6543 transaction pooler), `AUTH_DATABASE_URL` = `meptor_auth`, `DATABASE_MIGRATION_URL` **not** on the web server, `DATABASE_IDENTITY_HMAC_KEY`, `DATABASE_IDENTITY_KEY_ID`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL`; `DATABASE_POOL_MAX=1` on Vercel; Razorpay `RAZORPAY_WEBHOOK_SECRET` + platform admin allowlist; `OPENROUTER_API_KEY`. 
5. Provide `RAZORPAY_*` + a working **webhook-privileged** path (Section 4) if billing webhooks are enabled. 
6. Push `feature/phase-8-production-readiness` (we did not) OR a human creates a preview. On **Hobby**, verify preview availability for the repo; upgrade to **Pro** yourself if blocked — **not auto-upgraded**. 
7. Commit-author constraints are a **Vercel/Git provider** check; we cannot satisfy them by spoofing. 

**Vercel preview NOT produced:** no `vercel deploy`, no `git push`, no commit. Blocker = must be done by a human with Vercel + Git authority. 

---

## 8. Preserved
- All pre-existing dirty/untracked files retained untouched: `e2e/mis.spec.ts`, `playwright.config.ts`, `playwright.pg.config.ts`, `e2e/warmup.ts`, `e2e-*.log`, `e2e-debug-run*.log`, `e2e-import-run*.log`, `e2e-viewer-run*.log`, `.agents/trace-screenshots/`, `artifacts/release-qa/real-pg/browser-results.json`, `src/app/(app)/admin/settings/actions.ts`, `src/app/(app)/imports/actions.ts`, `src/app/(app)/income/actions.ts`, `src/db/index.ts`, `src/lib/release/production-env.ts`, `tests/db-pool.test.ts`, etc. No generated browser reports/log noise added by us; temporary `zz_probe.cjs` removed. No secrets printed.

## 9. Addendum — A-04/A-05 closure attempt (2026-12-06, uncommitted)

### A-04 Razorpay webhook DB security — IMPLEMENTED, NOT FULLY VERIFIED
- **Implemented (code):** `src/db/index.ts` `getWebhookDb()` (server-only `WEBHOOK_DATABASE_URL`, prod requires; no migration URL). `src/app/api/webhooks/razorpay/route.ts` uses `getWebhookDb()` only after raw-body HMAC verification. `src/lib/billing/webhook-processor.ts` calls narrow SQL functions (keeps TS transition matrix/stale/out-of-order/provider-reconcile; amount/currency/idempotency/paid-invoice/terminal protections preserved). 
- **Migration 0028 (`drizzle/0028_webhook_privileged_functions.sql`):** 8 SECURITY DEFINER functions, fixed `search_path=public`, schema-qualified, no dynamic SQL, no arbitrary org-id authority (org resolved from trusted provider subscription refs). REVOKE PUBLIC; REVOKE meptor_app; GRANT EXECUTE only to `meptor_webhook` (conditional). 
- **Real PG evidence (this turn):** all 8 functions owner `meptor_migrator`, `prosecdef=true`, `search_path=public`; PUBLIC EXECUTE false; meptor_app EXECUTE false; actual meptor_app call denied (42501). `tests/pg/billing-rls.pg.test.ts` **8/8 passed** rerun. `tests/pg/suite.pg.test.ts` **128/128 passed** rerun after migration.
- **BLOCKED:** `tests/pg/webhook-security.pg.test.ts` requires genuine `meptor_webhook` connection; `TEST_DATABASE_WEBHOOK_URL` missing and `meptor_webhook` role absent in disposable DB; migrator has no CREATEROLE/superuser. Real-role verification not simulated.

### A-05 Platform-admin DB security — IMPLEMENTED, NOT FULLY VERIFIED
- **Implemented (code/migration):** `drizzle/0029_platform_admin_privileged_functions.sql` adds `platform_admins` (RLS enabled; no meptor_app/auth/webhook table access) and SECURITY DEFINER functions: `app_platform_admin_assert/ensure_self/list_organisations/set_organisation_status/billing_overview/list_subscriptions/list_invoices`. Identity verified via signed `app_user_id()`; platform-admin authority requires `platform_admins` membership (and admin role for ensure_self). Status updates restricted to `active|suspended`; audit row inserted. No client-supplied admin boolean/email trusted for DB authority. `src/lib/platform-admin.ts` + platform routes refactored to use functions (real PG); server-side `requirePlatformAdmin()`/`PLATFORM_ADMIN_EMAILS` retained. PGlite fallback preserved (local dev only; not security evidence).
- **Not verified:** required real-PG platform-admin security tests not added/run; no dedicated platform DB role (functions granted to meptor_app but gated by verified identity + platform_admins). Marked not complete.

### E2E
- `e2e/mis.spec.ts:227` remains unresolved (timeout 240s / `incomeXlsx.body()` disposed). Not reproduced/fixed this turn.

### Still required
- Create `meptor_webhook` in disposable DB (superuser/DBA, per `docs/production/04-webhook-and-platform-admin-roles.sql`) + set `TEST_DATABASE_WEBHOOK_URL`; run `tests/pg/webhook-security.pg.test.ts`.
- Add/run real-PG platform-admin security tests (actual roles).
- Fix E2E and rerun full E2E.
- Run full ordered regression: webhook PG, platform-admin PG, billing-rls PG, full `pnpm test:pg`, import integration, org-access, full unit, full E2E, tsc, eslint, build, `pnpm audit --prod`. Do not claim Phase 8 complete.