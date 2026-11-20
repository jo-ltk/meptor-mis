# Security Audit — Release QA

> **Update 20 Nov 2026 (production preparation).**
> - **Expired sessions:** Business Development service wrapper threw a plain `PermissionError` (HTTP 403) when the session had ended. It now throws `SessionEndedError`, so every API answers **401** for no/expired/revoked/banned session and **403** only for a signed-in user lacking permission. Covered by `tests/business-development-access.test.ts` and `e2e/pg-auth-roles.spec.ts`.
> - **Cookies:** `Secure` + `HttpOnly` + `SameSite=Lax` and the `__Secure-` name are now explicit whenever `BETTER_AUTH_URL` is https; production refuses to start with an http:// URL (localhost excepted); HSTS header added. Proven in `tests/auth-hardening.test.ts`. Real HTTPS behaviour on Vercel is **[verify live]**.
> - **Rate limiting:** the previous default stored counters in instance memory — ineffective on serverless. Now database-backed (`rate_limit`, migration 0009, `meptor_auth` only): sign-in 5/min per address, reset request 3/5 min, others 100/min; 429 verified. `/api/assistant` and other APIs have **no** per-user limit (sign-in + role only) — accepted risk.
> - **Start-up seeding:** the restricted runtime role cannot seed under RLS; the app now seeds/migrates on start-up only with PGlite, `AUTO_MIGRATE=true` or an owner URL. Production keeps the owner credential off the web server.
> - **Env audit and storage:** `pnpm env:check`, `pnpm storage:check`; local storage refused on Vercel. See `docs/DEPLOYMENT.md`.
>
> ## Recruitment employee access (review, 20 Nov 2026)
> **Who can see recruitment data (candidates, employers, HR services, income, imports, weekly/monthly MIS, assistant, exports):** roles holding `reports:view` / `reports:export` / `imports:manage` — admin, manager, viewer (viewer read-only). **Employee holds only `bd:view` + `bd:assigned:write`.**
>
> **Enforcement points reviewed (all server-side):**
> - Pages: every recruitment page reaches `reportContext()` → `requirePage("reports:view")`, or calls `requirePage(...)` directly (`/imports`, `/candidates/new`, `/reports`, `/income` actions, admin pages). Employees are redirected to Business Development (no redirect loop, tested).
> - Server actions (`imports`, `income`, `leads-actions`, `candidate-actions`, admin settings/users): each begins with `requirePermission(...)`.
> - API routes: `/api/exports/*` (`reports:export`), `/api/template`, `/api/imports/*` (`reports:view`/`imports:manage`), `/api/assistant` (`reports:view`) all return 401/403 to employees.
> - Better Auth admin endpoints are refused for non-admins (tested).
> - The real-PostgreSQL browser role matrix exercises every page and API as admin, manager, employee and viewer.
>
> **Remaining risk (not fixed, by design of the current architecture):**
> 1. The legacy recruitment/income/import tables have RLS enabled with an **allow-all policy for `meptor_app`** (migration 0008). Employee isolation for them rests **only on application code**. A future missing `requirePermission`/`requirePage` call, or a SQL-injection flaw, would expose all recruitment data to any signed-in user, and the database would not stop it. Business Development, in contrast, is enforced by per-row RLS.
> 2. Anyone holding the `meptor_app` credential can read all recruitment data (and could set any BD user id). Keep it only in Vercel's encrypted settings; rotate every 90 days.
> 3. Original uploaded spreadsheets contain personal data; downloads need `imports:manage` and are audit-logged, but there is no automatic retention/deletion — agree a policy with Meptor.
> 4. New pages/actions must follow the pattern above; consider a CI check that every `page.tsx`/`route.ts` under `src/app/(app)` references a permission helper.
> 5. Employees can still see BD companies reached through an assigned enquiry or work order (documented BD limitation below).
>
> **Mitigation if Meptor wants database-level isolation for recruitment data:** replace the allow-all policies with per-table policies keyed on the same `app.user_id` mechanism BD uses (a separate project; not done here).

---
*Earlier updates below.*

> **Update 20 Nov 2026 — real PostgreSQL application review.** Authentication connection separation (`meptor_auth`), session handling, the four roles, BD RLS and financial append-only protection were verified in real browser sessions on PostgreSQL 18.7 (29/29). Six defects found and fixed (audit inserts without user context, `/setup` never locking, empty user directory, Employee redirect loop, unguarded `/business-development/settings`, 403-instead-of-401 on expired sessions). Legacy recruitment/income/import tables remain application-layer-only (allow-all policy for `meptor_app`): **no database-level employee isolation is claimed for them.** Not covered: `Secure` cookie flag and rate limiting (production/HTTPS only), hosted PostgreSQL. See `REAL_POSTGRES_APP_QA.md`.

**Status: Local checks pass; PostgreSQL and hosted-environment sign-off is open.**

## Database-level authorisation (RLS) — validated on real PostgreSQL 18.7 for Business Development (20 Nov 2026: 44/44)

**20 Nov update.** Real-server testing exposed that `audit_logs` and `"user"` had RLS but no policy for the runtime role; migration `0007` adds append-only audit INSERT (self-attributed, admin-read), a read-only user directory, and lock-only UPDATE policies on invoices/payments. Open: other legacy tables still have no runtime-role policy (see POSTGRESQL_VALIDATION.md).

**Design**
- **Roles.**
  - `meptor_migrator` owns the schema and tables.
  - `meptor_app` is the runtime role. It is not a superuser, has no `BYPASSRLS`, owns nothing and cannot `CREATE`. It has no `DELETE`/`TRUNCATE` on `bd_*`, and no `UPDATE` on the append-only `bd_*` tables (follow-ups, quotation and work history, invoices, payments, allocations).
- **User context.**
  - The user id comes only from the verified Better Auth session. It is set with `set_config('app.user_id', $1, true)` as the first statement of each Business Development transaction.
  - The setting is transaction-local, so it is discarded at commit or rollback and cannot leak across pooled connections.
  - Nested calls reuse the transaction; a nested call with a different user throws.
  - Code outside a context fails closed.
- **Role resolution.**
  - The role is never read from the client or from a setting. `app_user_role()` (`SECURITY DEFINER`, pinned `search_path`) reads it from `"user"` and ignores banned users.
  - A forged `app.user_role` setting has no effect.
- **FORCE RLS: not used, by design.** The runtime role is a non-owner, so RLS always applies to it. The owner must bypass RLS for migrations and for the definer helper functions.
- **Policies mirror `src/lib/permissions.ts` and `service.ts`:**
  - Admin: everything.
  - Manager: pipeline and finance, but not the settings lists.
  - Employee:
    - reads only their own enquiries and work orders, plus records reached through them (companies, follow-ups, tasks, quotations and their history, work history, invoices, allocations, and payments allocated to their invoices);
    - writes only to their own enquiries, tasks and work orders, without reassigning them;
    - adds follow-ups and work history only on their own records, attributed to themselves.
  - Viewer: read-only.
  - Finance writes (invoices, payments, allocations): Admin and Manager only.

**Residual limitations, not hidden**
- RLS is row-level. An employee updating their own enquiry or work order is not column-restricted at the database level. Application code still limits which fields change.
- `bd:reopen` (admin-only reopen) is enforced in the application only; Managers can update enquiries at the database level.
- Employees can see a company through an assigned work order as well as an assigned enquiry. This is slightly broader than `listCompanies`, and is needed for the work-order joins.
- Identity is only as trustworthy as the server. Anyone holding `meptor_app` credentials can set any `app.user_id`, so those credentials must stay server-side.
- PGlite and local development connect as a superuser, so RLS is bypassed there by design. Only a deployment using `meptor_app` gets the database layer.

**Validation status:** real PostgreSQL RLS tests are prepared but **BLOCKED** (no disposable database configured). The PGlite pre-check passed 33/33; this is not release evidence.

---
*Earlier history below.*

## Dependency audit

The three previously reported moderate transitive advisories were addressed with scoped pnpm overrides:

| Package path | Resolution |
|---|---|
| `@esbuild-kit/core-utils` → `esbuild` | `0.25.12` |
| `exceljs` → `uuid` | `11.1.1`; ExcelJS UUID v4 CommonJS call path has a regression test |
| `@ts-morph/common` / `@typescript-eslint/typescript-estree` → `minimatch` | `11.0.1` |

`shadcn` was moved to `devDependencies`. Both `pnpm audit` and `pnpm audit --prod` now exit successfully and report no known vulnerabilities. See `full-dependency-audit.*` and `dependency-audit.*`.

## Application controls reviewed

- Existing server routes/actions use server-side session and permission checks; the local suite covers role grants and Viewer write denial.
- New service-level tests verify assigned-employee filtering, cross-owner record ID denial, ownership checks on attempted writes, employee finance denial, and Manager/Viewer distinctions.
- These tests use PGlite and mocked sessions. They do not prove route-level coverage or database RLS isolation in PostgreSQL.
- Migration `0005_bd_enable_rls` enables RLS on BD tables without client-facing policies. PostgreSQL table owners, superusers, and `BYPASSRLS` roles can bypass RLS unless forced. Actual deployed roles and policies remain uninspected.
- Secrets are server-only by documented configuration. `.env.local` is ignored and untracked; no secret values were emitted.
- Existing headers include `nosniff`, `Referrer-Policy`, `X-Frame-Options`, and `Permissions-Policy`. HSTS/CSP and secure-cookie behavior still need verification on the hosted HTTPS origin.

## Open security gates

1. Verify PostgreSQL roles, ownership, RLS flags/policies, and direct access boundaries using a disposable real database.
2. Test employee cross-owner reads/writes via HTTP routes and server actions, not only service calls.
3. Verify hosted HTTPS, cookies, headers, secret configuration, storage permissions, and sanitized logs.
4. Confirm retention and deletion behavior for uploaded recruitment files containing personal data.

No push, deploy, production database access, or hosted security scan was performed.

## Addendum 2026-11-19: database-level isolation finding

`drizzle/0005_bd_enable_rls.sql` enables RLS on the 13 `bd_*` tables but defines **no policies**, no `FORCE ROW LEVEL SECURITY`, and nothing in `src/` sets a per-request user (`set_config` / `current_setting` not used).
Effect: RLS only blocks non-owner roles (e.g. Supabase Data API roles). The app's own connection (table owner / BYPASSRLS) is unaffected, so Employee A vs Employee B isolation, Viewer read-only and Finance restriction are enforced **in application code only**, not by the database.
Real-PostgreSQL RLS tests: **BLOCKED** (no disposable database). Proper DB-level isolation would need a non-owner runtime role, transaction-local user context (`SET LOCAL` inside every request transaction) and policies. This is an architectural change and has not been implemented pending approval.
