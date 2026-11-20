# Meptor MIS — real PostgreSQL application QA (browser + restricted roles)

**Run date:** 20 November 2026 (Asia/Kolkata) · **Branch:** `codex/business-development-module` · **PostgreSQL:** 18.7, local, disposable database `meptor_mis_test`
**Nothing was pushed, merged or deployed.** Raw output: `artifacts/release-qa/real-pg/` (run logs, `browser-results.json`).

> **Update 20 Nov 2026 (production prep):** re-run after adding migration 0009 and auth hardening: `pnpm test:pg` 50/50, `pnpm test:e2e:pg` 29/29 (an earlier run had one probable timing flake). `Secure` cookies and rate limiting, previously uncovered, are now proven in `tests/auth-hardening.test.ts` (production mode, HTTPS URL). Real HTTPS on a host is still untested.

## Verdict

| Target | Decision | Why |
|---|---|---|
| Local / internal demo on PostgreSQL with the three restricted roles | **READY, with the conditions below** | The real app passed 29/29 browser tests on real PostgreSQL with `meptor_app`, `meptor_auth` and `meptor_migrator`; 50/50 PostgreSQL security tests still pass. |
| Hosted demo / production | **NOT READY** | No hosted PostgreSQL, HTTPS, production-mode (`next start`) browser run, or Payload POC was tested. Legacy recruitment tables are authorised in the application layer only. |

Real-PostgreSQL browser testing found **six real defects that PGlite and the 50 DB tests could not see**. All are fixed and now covered by tests (section 6). Without those fixes the app was **not usable** under the restricted roles (first-admin setup, every audited admin action, user list, assignee list and the Employee landing page were broken).

## 1. Database configuration

Checked without printing secrets (passwords masked).

| Check | Result |
|---|---|
| `.env.local` `DATABASE_URL` | **`pglite:./.data/pglite` — the everyday dev setup does NOT use `meptor_app`.** `AUTH_DATABASE_URL` and `DATABASE_MIGRATION_URL` are not set there. This is by design for local PGlite dev; it means the role split is only exercised by the test environment below. |
| `.env.test.local` | Three URLs: `meptor_migrator`, `meptor_app`, `meptor_auth`; all `localhost:5432/meptor_mis_test`. |
| Real-role app profile | New `node scripts/with-env.mjs pg …` profile maps `DATABASE_URL`→`meptor_app`, `AUTH_DATABASE_URL`→`meptor_auth`, `DATABASE_MIGRATION_URL`→`meptor_migrator`, and **refuses to start** unless each URL is localhost, the right role and the database `meptor_mis_test`. The prepare script and test harness additionally require the disposable-database marker. |
| Role attributes (checked in a browser-suite test) | `meptor_app` and `meptor_auth`: not superuser, no `BYPASSRLS`. |
| `meptor_auth` privileges | Can `SELECT` exactly `account`, `session`, `user`, `verification` and no other table. |
| `meptor_app` and auth data | Sees **0 rows** in `session`, `account`, `verification` and cannot insert a session row (no RLS policy). |
| Live connections (`pg_stat_activity`, app running) | Separate pools: `meptor_app` 5, `meptor_auth` 2, `meptor_migrator` 1 (the test client). |
| Credentials in client code | Production bundle scan (`.next/static`): no URLs, role names or values. Three chunks contain only the *names* `SETUP_TOKEN`/`BETTER_AUTH_SECRET` in help text and the Better Auth env reader. No `NEXT_PUBLIC_` variables exist in `src/`. Rendered HTML and the session JSON were also checked for `postgres://`, role names, and `password`/`hash`. |

## 2. Real authentication (Next.js app on PostgreSQL)

All through the real UI/HTTP; direct DB access only to assert.

| Area | Result |
|---|---|
| First administrator (`/setup`) | Wrong token refused; correct token creates the admin; audited; `/setup` then shows “Setup is complete”. **Fixed two defects here (D1, D2).** |
| Admin login / logout | Pass. Logout via the real sidebar removes the `session` row and clears the cookie. |
| Invalid credentials | Generic message in the UI; API returns identical 401 body for a wrong password and an unknown user (no user enumeration); no cookie set. Public sign-up refused, no user created. |
| Session creation | One `session` row per login for the right user; expiry ≈ 7 days; cookie `HttpOnly`, `SameSite=Lax`, `Path=/`, value is signed. |
| Persistence | Survives reload and navigation; `get-session` returns the DB user. |
| Expiry | Row set to the past → pages redirect to `/login`, API returns **401** (was 403; fixed, D6). Deleted session row (server-side revocation) → refused. |
| Invalidation after logout | A captured cookie replayed in a fresh browser context is refused (page → login, API 401). |
| Banned user | Open session stops working immediately; new sign-in refused; zero sessions remain. Also exercised through the User management UI (Deactivate/Activate). |
| User permissions | Non-admin calls to `create-user`, `set-role`, `ban-user`, `remove-user`, `list-users` all refused; nothing created. |
| Password/session data | `account.password` is a salt:scrypt hex hash; the plaintext is absent from `account` and `audit_logs`. |
| Origin check | Sign-in POST with a foreign `Origin` → 403. |
| **Better Auth uses only `meptor_auth`** | Evidence: the app works with `AUTH_DATABASE_URL` set, while `meptor_app` has **no** access to session/account rows (it cannot even insert one), so Better Auth cannot be using `meptor_app`; `pg_stat_activity` shows a dedicated `meptor_auth` pool. One more place now deliberately uses the auth connection: the first-admin user count (D2). |

## 3. The four roles (real browser sessions)

Pages are checked against `can()` for every nav page plus `/candidates/new`, `/payments/new`, `/business-development/settings`; “denied” = redirected to a page the role can open with `?denied=1`. A denied page's raw HTTP body also contained no page content or other users' e-mails.

| Page | admin | manager | employee | viewer |
|---|---|---|---|---|
| `/` | ok | ok | denied | ok |
| `/weekly`, `/monthly`, `/candidates`, `/employers`, `/hr-services` | ok | ok | denied | ok |
| `/income`, `/imports/history`, `/reports` | ok | ok | denied | ok |
| `/business-development`, `/companies`, `/enquiries`, `/quotations`, `/work`, `/invoices` | ok | ok | ok | ok |
| `/imports`, `/candidates/new`, `/payments/new` | ok | ok | denied | denied |
| `/admin/users`, `/admin/settings`, `/admin/audit` | ok | denied | denied | denied |
| `/business-development/settings` | ok | denied | denied | denied |

| API route (HTTP status) | admin | manager | employee | viewer |
|---|---|---|---|---|
| `GET /api/exports/weekly` | 200 | 200 | 403 | 200 |
| `GET /api/template` | 200 | 200 | 403 | 200 |
| `GET /api/imports/:id/file` | 404 | 404 | 403 | 403 |
| `GET /api/imports/:id/rejected` | 404 | 404 | 403 | 404 |
| `POST /api/assistant` | 200 | 200 | 403 | 200 |
| `POST /api/business-development/companies` | 201 | 201 | 403 | 403 |
| `GET /api/business-development/invoices/:id/balance` (random id) | 404 | 404 | 404 | 404 |
| `POST /api/auth/admin/create-user` | 200 | 403 | 403 | 403 |

(404 = authorised but record not found.) The sidebar shows exactly the links each role may open.

**Data visibility (BD, enforced by PostgreSQL RLS):** Employee 1 sees only the company/enquiry assigned to them; Employee 2 only theirs; direct URLs to the other record show nothing; employees have no “Create company” form; each can save a follow-up only on their own enquiry (verified in `bd_follow_ups`). Manager, Viewer and Admin see both. Viewer has no follow-up form. With **no** user context, `meptor_app` sees 0 BD rows, 0 users, 0 sessions.

**Server actions:** User management (add, duplicate e-mail, role change, password reset which revokes sessions, deactivate/activate, “only administrator cannot demote themselves”) pass in the UI as Admin and write audit rows attributed to the admin. BD actions run under each role as above.

## 4. Recruitment MIS under `meptor_app` (real reads and writes)

As MIS Manager, through the real wizard: Employer import, HR Services import, Income import with one deliberately invalid row (rejected-rows `.xlsx` downloaded, valid row saved), Targets import, and the “Set target” dialog; then Employers, HR Services, Income, Weekly, Monthly, Dashboard, Reports, CSV exports, Import history (uploader name shown) and the import detail page (“by PG Manager”). Candidate import with an unknown stage, rejected rows and import history are also covered by the existing `mis.spec.ts` on PostgreSQL. Audit rows `import.upload`, `import.commit`, `target.save`, `report.export` exist, attributed to the real user.

Viewer: reads reports and exports, no “Set target”, `/imports` denied. Employee: every recruitment page denied.

**Limitation (unchanged, stated plainly):** `leads`, `hr_service_leads`, `income_*`, `targets`, `import_*` etc. have an *allow-all* policy for `meptor_app`. They are authorised by the application layer only. A browser test records that `meptor_app` reads them without any user context (6 leads, 1 HR lead, 1 income entry, 2 targets). **There is no database-level employee isolation for these tables.**

## 5. Business Development, financial protection, existing gate

- Existing browser scenario Company → Enquiry → Follow-up → Quotation (Sent/Accepted) → Work order → Completed → Invoice → Payment (1,000 received, 500 allocated, ₹4,500 outstanding, Unapplied payments shown) → balance API → Viewer read-only: **pass on real PostgreSQL**. No-response closure after 3 follow-ups: pass.
- Reports (BD dashboard, weekly/monthly) render for all permitted roles.
- Append-only: through `meptor_app`, `DELETE`/`TRUNCATE` on `bd_invoices`, `bd_payments`, `bd_payment_allocations` and `UPDATE` of invoice status / payment amount are all refused.
- **`pnpm test:pg`: 50/50 passed, before and after all fixes** (PostgreSQL 18.7).

## 6. Defects found by real-PostgreSQL browser testing (all fixed)

| # | Defect | Impact before fix | Fix |
|---|---|---|---|
| D1 | `audit()` inserted into `audit_logs` with no user context; policy `audit_logs_insert` requires one | First-admin setup showed an error **after** creating the admin; every audited legacy action (users, settings, imports, targets, exports) failed | `src/lib/audit.ts` now binds the verified user id (`withUserContext`, or `set_config` inside a supplied transaction). Policy untouched |
| D2 | `/setup` counted users with `meptor_app` (RLS hides `user` rows when signed out) → always 0 | **Setup page stayed open forever**; anyone with the setup token could add admins | `userCount()` uses the auth connection |
| D3 | User directory reads (Admin → Users, assignee dropdown, import uploader name, last-admin check, duplicate-e-mail check) used `getDb()` with no context | Empty user list / empty assignee list / “unknown” uploader (silent) | Reads run inside `withUserContext` (policy `user_directory_select`) |
| D4 | Employee (no `reports:view`) redirected to `/?denied=1`, which is the dashboard | Redirect **loop / blank page** right after Employee login | `requirePage` sends such roles to `/business-development` |
| D5 | `/business-development/settings` had no page-level guard | Manager, Employee and Viewer could open it and saw the “add” form (the action itself was refused) | `requirePage("bd:settings")` |
| D6 | Expired/revoked session on an API returned 403 | Wrong status code (page behaviour was correct) | `SessionEndedError` → 401 |
| — | Setup failure was swallowed silently | No clue in the server log | Message-only `console.error` (no input, no secrets) |

## 7. Full regression (final, after all fixes)

| Command | Result |
|---|---|
| `pnpm audit` | PASS — no known vulnerabilities |
| `pnpm audit --prod` | PASS — no known vulnerabilities |
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS |
| `pnpm test` | PASS — 9 files / 132 tests (PGlite) |
| `pnpm test:e2e` (PGlite) | PASS — 9/9 (PG-only spec excluded from this config) |
| `pnpm test:pg` | PASS — 50/50, PostgreSQL 18.7 |
| `pnpm test:e2e:pg` (**real PostgreSQL, 3 roles**) | PASS — **29/29** (9 existing + 20 new) |
| Production build (`DATABASE_URL=pglite:memory pnpm build`) | PASS |

New: `playwright.pg.config.ts`, `e2e/pg-auth-roles.spec.ts`, `tests/pg/prepare-browser-db.ts`, `pg` profile in `scripts/with-env.mjs`, script `pnpm test:e2e:pg` (wipes and re-migrates `meptor_mis_test` only). `e2e/mis.spec.ts` now takes its origin/setup token from env so the same 9 tests run on both servers.

## 8. Final security review

- **Auth connection separation — good.** Dedicated role and pool; the runtime role cannot read sessions, password hashes or verification tokens. Residual: the app role *can* read the `user` directory (id, name, e-mail, role, banned) once signed in, by design.
- **Legacy table boundary — weak by design, now verified and documented.** App-layer authorisation only; any code path or leaked `meptor_app` credential can read/write recruitment and income data without a user. Recommended future work: per-role policies or a view layer.
- **BD RLS — verified end-to-end in browsers** (assignment isolation, no context = no rows, viewer/employee write denial).
- **Financial append-only — verified** for the runtime role (no DELETE/TRUNCATE/UPDATE).
- **Environment and secrets:** no secret values printed or committed; `.env.test.local` git-ignored. `.env.local` still holds a `SETUP_TOKEN` — remove it now that the admin exists. The browser-test secret/token values are throw-away test values.
- **Session security:** HttpOnly + SameSite=Lax, signed cookie, 7-day expiry, server-side revocation on logout/ban/password reset, origin check, no sign-up, generic login errors, security headers (`nosniff`, `X-Frame-Options: DENY`, referrer policy, permissions policy), `Cache-Control: no-store` on `/login`. **Not tested:** `Secure` cookie flag and Better Auth rate limiting (both only active in production over HTTPS; browser tests ran on `next dev` over HTTP), the daily sliding refresh, and an actual 7-day lapse (expiry was simulated by editing `expires_at`).
- **Errors/logs:** the server output of the final 29-test run contained only three Better Auth `WARN … Invalid password` lines (from the deliberate bad-login tests) — no stack traces, connection strings, passwords or tokens. Users see generic messages; DB error codes are mapped to friendly text.
- **Open minor:** `src/lib/business-development/service.ts` still raises a plain `PermissionError` for a missing session, so BD APIs return 403 (not 401) for an expired session. No data exposure.
- Nothing was weakened to make tests pass: no policy, grant or role was changed; all fixes are in application code.

## 9. Remaining before production

1. Run `pnpm test:e2e:pg`-equivalent against a **hosted** PostgreSQL with the three roles, over HTTPS in production mode (`next start`) to cover `Secure` cookies and rate limiting.
2. Set `AUTH_DATABASE_URL` and `DATABASE_MIGRATION_URL` in the real environment (dev `.env.local` still uses PGlite) and remove `SETUP_TOKEN` after setup.
3. Decide whether legacy recruitment tables need database-level isolation.
4. Payload integration POC remains untested (no isolated provisioning).
