# Phase 9.1 — Attack-Surface Inventory

**Application:** Meptor MIS — multi-tenant SaaS Recruitment / HR Services / Business Development / Finance.
**Stack:** Next.js 16.4.6 App Router, React 19.3, TypeScript 5, PostgreSQL 18.7 (real; PGlite only for local dev), Drizzle ORM 0.45.4, Better Auth 1.7.25 (email+password, admin + twoFactor plugins, DB-backed sessions/rate-limit), Supabase Storage + Supavisor (or local storage), Razorpay test-mode, Sentry, Vercel, Zod.
**Target assessed:** local application + disposable PostgreSQL `meptor_mis_test`. No production. No live payments. No unauthorised scanning.

Evidence: `git ls-files`, route enumeration, `src/proxy.ts`, `src/lib/*`, `drizzle/*.sql`, `docs/production/*`. Baseline preserved: branch `feature/phase-8-production-readiness`, HEAD `e8020e3e4e536af55de580ea09c637b1880f4e13`, substantial uncommitted Phase-8 work (recorded; untouched).

## Public pages (no session required)
- `/login`, `/login/forgot-password`, `/login/reset-password`, `/login/two-factor` (`src/app/login/**`)
- `/setup` — one-time first-admin; `SETUP_TOKEN`; `production-env` requires `SETUP_TOKEN` removed once admin exists; `disableSignUp: true`.
- `/_next/*` static assets; `/favicon.ico`, icons, `public/*`.
- **Public API:** `/api/auth/*` (Better Auth catch-all `[...all]`); `/api/storage/local` (local-storage read of own uploads; `/api/storage/local` in `proxy` PUBLIC); `/api/webhooks/razorpay` (**not** session-public — gated by HMAC-SHA256 signature + `x-razorpay-event-id`, dedicated `meptor_webhook` role); `/api/health`, `/api/health/live`, `/api/health/ready` (route itself no auth BUT `proxy` middleware blocks unauthenticated `/api/*` not in PUBLIC → **401**; see `01` finding P9-INFO-HEALTH).
- **Not public:** `proxy.ts` redirects unauthenticated pages → `/login`, returns 401 for `/api/*`. Public allowlist = `/login`,`/setup`,`/api/auth`,`/api/storage/local`.

## Authenticated pages (`src/app/(app)/**`, server `requirePage`/`requireOrganisationPage` re-check session + role; proxy is optimistic only)
- Dashboard `/`, `weekly`, `monthly`, `reports`
- Recruitment: `candidates`, `candidates/new`, `leads`, `leads/new`, `employers`, `enquiries`, `enquiries/[id]`, `hr-services`, `companies`, `companies/[id]`, `companies/[id]/balance`, `follow-ups`
- Business Development: `business-development`, `business-development/settings`, `bd`-backed `quotations`, `quotations/[id]`, `work`, `work/[id]`, `invoices`, `invoices/[id]`, `payments`, `payments/new`, `leads`
- Finance/Income: `income`, `payments`, `invoices`, `quotations`
- Imports: `imports`, `imports/[id]`, `imports/history`
- Account/org: `account`, `account/security`, `onboarding`, `invitations`, `invitations/accept`, `organisation` (via admin)
- Admin pages (`org role`/`users:manage`/`settings:manage`/`audit:view`/`records:archive`, org-scoped `canOrg`, server-checked): `admin/organisation`, `admin/users`, `admin/settings`, `admin/audit`, `admin/archived`, `admin/backups`, `admin/integrations`, `admin/billing`, `admin/monthly`

## Platform-admin pages (`requirePlatformAdmin`: `user.role='admin'` + `PLATFORM_ADMIN_EMAILS` allowlist + DB `app_platform_admin_ensure_self()` + `app_platform_admin_assert()` + `platform_admins` membership; org owner/admin is NOT auto platform-admin)
- `admin/platform`, `admin/platform/billing`, `admin/platform/billing/plans`, `admin/platform/billing/subscriptions`, `admin/platform/billing/invoices`

## API endpoints (`src/app/api/**/route.ts`) — 43 routes
**Auth:** `GET/POST /api/auth/*` (Better Auth; sign-in/email, sign-out, get-session, password reset, invite, admin user ops, 2FA...).
**Organisations:** `GET/POST /api/organisations`, `GET/PATCH /api/organisations/current`, `POST /api/organisations/switch`, `GET /api/organisations/current`...
- members: `GET/POST /api/organisations/current/members`, `PATCH/DELETE /api/organisations/current/members/[memberId]` (`org:members:manage`)
- invitations: `GET/POST /api/organisations/current/invitations`, `PATCH/DELETE .../invitations/[invitationId]`, `POST /api/organisations/invitations/accept`, `POST /api/organisations/invitations/accept` (signed token, `app_org_accept_invitation`)
- **Billing (org):** `GET /api/organisations/current/billing/subscription`, `POST /api/organisations/current/billing/subscription` (**P9-RBAC-BILLING-001 FIXED**), `GET .../billing/history`, `GET .../billing/plans`, `GET .../billing/overview`
- **Integrations (org):** `GET /api/organisations/current/integrations`, `GET/PUT/DELETE /api/organisations/current/integrations/[provider]`, encrypted at rest AES-256-GCM, secrets never returned
**Platform admin:** `GET /api/platform/organisations`, `GET/POST /api/platform/organisations/[id]/status`, `GET /api/platform/billing/overview`, `GET /api/platform/billing/subscriptions`, `GET /api/platform/billing/invoices`, `GET/POST /api/platform/billing/plans`, `GET/PUT /api/platform/billing/plans/[code]` (all `requirePlatformAdmin` + SECURITY DEFINER `app_platform_*`; `PUT/POST` plan = platform-admin; `app_platform_set_organisation_status` restricts status to active/suspended + audit)
**Business Development:** `GET /api/business-development/companies`, `GET /api/business-development/invoices/[id]/balance`, `GET /api/business-development/invoices/[id]/pdf`
**Recruitment/BD/HR data** flows through server actions + Drizzle on `withActiveOrganisationContext` + RLS; see Server Actions.
**Exports:** `GET /api/exports/[report]` (report allowlist; `requirePermission('reports:export')`; `withActiveOrganisationContext`; `safeCell` formula-injection; `no-store`; filename sanitised; `x-content-type-options`); `src/lib/reporting/exports.ts`; invoice PDF `/api/business-development/invoices/[id]/pdf`, `/invoices/*`
**Imports:** `GET /api/imports/[id]/file`, `GET /api/imports/[id]/rejected` (`imports:manage`; org-scoped; signed); `src/app/(app)/imports/actions.ts` (`use server`); upload `PUT /api/storage/upload` (`imports:manage`; `verifyUploadToken`; `checkDeclaredMime`; `detectKind`; ZIP-signature; size cap; no `.xls/.xlsm/.xlsb`; no formula eval; no temp executable); `GET /api/imports/[id]/rejected`
**Storage:** `PUT /api/storage/upload`, `GET /api/storage/local`, `GET /api/storage/local/[...key]`-style `/api/storage/local`, `src/lib/storage.ts` (local + Supabase; org-prefixed keys; `verifyUploadToken`; signed)
**Template:** `GET /api/template` (`org...`; candidate CSV template)
**Assistant:** `POST /api/assistant` (`requirePermission`; rate-limit; data-only mode; no tool that mutates; `OPENROUTER_API_KEY` server-only; `https` base; no SSRF from user)
**Webhook:** `POST /api/webhooks/razorpay` (HMAC-SHA256 raw body; `x-razorpay-signature`; `x-razorpay-event-id`; `app_webhook_*` SECURITY DEFINER; `meptor_webhook`; idempotent `ON CONFLICT`; out-of-order protection; never mark paid without valid signature; no caller org; `providerFetcher:null`; production requires `WEBHOOK_DATABASE_URL`=`meptor_webhook`)
**Health:** `GET /api/health`, `GET /api/health/live`, `GET /api/health/ready` (no internals; 503 `not_ready`; proxy auth-blocks unauthenticated)

## Server actions (`"use server"`, 10 files; all re-check session + org role + `withActiveOrganisationContext` + `friendlyError` no-leak; `bodySizeLimit:2mb`)
- `app/(app)/admin/backups/actions.ts` `runLocalBackupAction` (`settings:manage`; local-only `LOCAL_BACKUP_ENABLED=1`; refuses Vercel; localhost-only host; GPG AES-256; SHA256SUMS; decrypt-verify; **needs pg_dump/gpg on host; NOT RUN here**)
- `app/(app)/admin/settings/actions.ts`, `app/(app)/admin/users/actions.ts`, `app/setup/actions.ts`, `app/(app)/demo-role-actions.ts` (demo impersonation; `impersonatedBy`; non-production)
- `app/(app)/business-development/actions.ts`, `app/(app)/candidate-actions.ts`, `app/(app)/leads-actions.ts`, `app/(app)/income/actions.ts`, `app/(app)/imports/actions.ts`
- `src/lib/runAction` wrapper; `requirePermission`/`requireOrganisationPermission`

## Authentication endpoints (Better Auth `/api/auth/*`)
sign-in/email, sign-out, get-session, request-password-reset, reset-password, change-password, createUser (admin), set-role, ban/unban, list-users, 2FA enable/verify/disable, invite, admin plugin... `disableSignUp`, `minPasswordLength:10`, `maxPasswordLength:128`, `resetPasswordTokenExpiresIn:3600`, `session.expiresIn:604800`, `updateAge:86400`, `rateLimit` DB (`sign-in/email` 5/min/address prod; reset 3/5min; reset-password 5/5min; max100; `AUTH_SIGNIN_RATE_LIMIT_MAX` test-only + prod-forbidden), `secret` `BETTER_AUTH_SECRET`, `trustedOrigins`, `MISSING_OR_NULL_ORIGIN` CSRF check, `useSecureCookies` + `__Secure-` when https + `assertSecureBaseUrl`, `sanitizeAuthLog`, `sendPasswordResetEmail`.

## Organisation management endpoints — see Organisations above; `app_create_organisation`, `app_resolve_user_org`, `app_org_accept_invitation`, `app_platform_*`.

## Billing endpoints — see Org billing + Platform admin + Razorpay webhook + `src/lib/billing/*`. `meptor_webhook`; `app_webhook_*`; `billing_*` tables. **P9-RBAC-BILLING-001 FIXED** (org `org:members:manage` gate added). **Note P9-DB-001/003/004** (billing tables RLS gaps).

## Business Development endpoints — `/api/business-development/*`, server actions, `bd_*` tables RLS org-scoped + `app_assigned_*`, `canOrg('bd:*')`, `app_is_employee` assigned-only.

## Recruitment & HR endpoints — server actions + RLS on `leads`,`hr_service_leads`,`stage_definitions`,`lead_snapshots`,`lead_stage_events`,`income_*`,`targets`,`import_*`. `app_reads_all`/`app_is_staff`/`app_is_employee`; no employee recruitment access.

## Multi-tenant model
- `organisations`, `organisation_members(role owner/admin/manager/employee/viewer)`, `organisation_settings`, org-scoped tables `organisation_id = app_current_org_id()`.
- `app_current_org_id()` SECURITY DEFINER: verified `app_verified_claims()` + membership + `organisations.status='active'`, else NULL (fail closed). No `app.user_id` fallback. No tenant-ID-from-client fallback. `withOrganisationContext` re-validates membership before `withUserContext`.
- Server-signed short-lived HS256 JWT (`iss=meptor-mis`,`aud=meptor-mis-db`,`sub`,`org_id`,`iat`,`exp≤300s`,`kid`, 30s skew) verified **in PostgreSQL** via `pgcrypto`/`sha256` HMAC against owner-only `identity_verification_keys`. `DATABASE_IDENTITY_HMAC_KEY` server-only ≥32 bytes hex; key never returned. App role cannot read key. `app_user_role()` reads `user.role` + not banned from DB, ignores token claims. Transaction-local `app.identity_token`, `statement_timeout=25s`, `idle_in_transaction_session_timeout=30s`, nested-context guard.
- Roles: global `user.role` (admin/manager/employee/viewer) + per-org `organisation_members.role`. **Platform admin separate** (`platform_admins` + `PLATFORM_ADMIN_EMAILS`, app-level; DB requires `role='admin'`+membership; A-05 accepted).

## Findings cross-references
- **P9-RBAC-BILLING-001** (High) — `02`/`06`/`09`. 
- **P9-DB-001** `billing_events` no RLS (Medium) — `04`. **P9-DB-003** `billing_webhook_events` no RLS (Medium) — `04`. **P9-DB-004** `subscription_plans` no RLS + app arwd (Medium) — `04`. **P9-DB-PUBLIC-EXEC** PUBLIC EXECUTE SECURITY DEFINER (Low) — `04`. 
- **P9-SEC-GCM** (Low) — `02`. **P9-INFO-SESSION-TOKEN** (Informational) — `05`. **P9-INFO-HEALTH** (Informational) — `07`. 
- **P9-INFO-SUPABASE-LOCAL** `.env.production.local` untracked gitignored local JWT (Informational) — `03`. 
- **Glob GHSA-c6wh-w8c3-cv3g** deferred moderate (Accepted) — `03`. **A-05 PLATFORM_ADMIN_EMAILS** app-level (Accepted) — `06`. 
- **CSP `unsafe-inline`** (Medium, accepted design) — `11`/`12`. **ZAP SQLi `/_next/image`** (High → FALSE POSITIVE confirmed) — `11`.
