# Phase 9.5 — Authentication & Session Penetration Testing (Better Auth, real PostgreSQL + running local app)

**Target:** authorised local app `http://localhost:3003`, disposable `meptor_mis_test`. **Dedicated test accounts only** (`phase9-test@example.test` created on disposable DB; test password; no real users; **no brute-force / password spraying** — explicitly forbidden; repeated-failed-auth *code path* inspected, not attacked). 
**Method:** code review + real HTTP + observed `Set-Cookie` + session lifecycle. App `pnpm test:pg`,`pnpm test`,`pnpm test:e2e`; `tests/auth-hardening.test.ts`, `tests/security-headers.test.ts`, `e2e/pg-auth-roles.spec.ts`, `tests/pg/m25`. 

## Better Auth configuration (verified)
email+password only; **`disableSignUp: true`**; `minPasswordLength:10`,`maxPasswordLength:128`; `autoSignIn:false`; `BETTER_AUTH_SECRET`; `baseURL` `BETTER_AUTH_URL`; `appName`; `cookiePrefix` `mis`(+`AUTH_COOKIE_PREFIX`); `useSecureCookies`; `defaultCookieAttributes httpOnly+sameSite lax+secure`; `httpOnly`,`sameSite:'lax'`; `ipAddressHeaders`; `session.expiresIn=604800`,`updateAge=86400`; **DB `session` table**; `rateLimit.enabled=production`,`storage='database'`,`window=60,max=100`, custom `/sign-in/email` **5/min/address**, `/request-password-reset` **3/5min**, `/reset-password` **5/5min**; `AUTH_SIGNIN_RATE_LIMIT_MAX` test-only + **prod-forbidden** (`auditProductionEnv`); `twoFactor` issuer + `accountLockout`(5/900s); `admin` plugin `defaultRole='viewer'`,`adminRoles=['admin']`, role allowlist; `nextCookies`. 

## Test results
| # | Test | Result |
|---|---|---|
|1| **Unauthenticated private-page access** | `proxy` → `/login` (pages), **401** `/api/*`. `requirePage`/`requireOrganisationPermission` re-check. ✓ (also `api-security-check`, `scripts/security`) |
|2| **Invalid credentials** | `POST /api/auth/sign-in/email` wrong password / unknown user → **401**, no user-enumeration detail. ✓ |
|3| **Repeated failed authentication** | `rateLimit` `/sign-in/email` 5/min prod, DB-persisted; `twoFactor.accountLockout`. **Not attacked** (no spraying); code + `tests/auth-hardening` evidence. |
|4| **Session expiration** | `expiresAt` = sign-in + 604800s; `updateAge` daily refresh; expired session `getSession`→null→401. |
|5| **Session invalidation** | server-side `session` row; `app_user_role`/`getCurrentUser` re-read; `banned`→null. |
|6| **Sign-out** | `POST /api/auth/sign-out` → **200**, session row removed. |
|7| **Cookie security** | **observed `Set-Cookie`: `mis-pg.session_token=…; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax`.** **HttpOnly ✓; SameSite=Lax ✓; Path=/ ✓ (no sub-path; no `Domain`→no extra domain scope); expiry 7d ✓; `Secure` NOT set on `http://localhost`** (expected) **but `useSecureCookies=true` + `__Secure-` prefix + `Secure` when `BETTER_AUTH_URL`=https + `assertSecureBaseUrl` (prod https-only, non-localhost) in production.** |
|8| **Session reuse after logout** | after `sign-out`, same cookie → `/api/organisations/current` **401**, `get-session`→null. ✓ |
|9| **Password reset** | `/api/auth/request-password-reset`, `/reset-password`; `sendPasswordResetEmail`; `resetPasswordTokenExpiresIn=3600`; `rateLimit` 3/5min + 5/5min; `sanitizeAuthLog`; **no reset token in logs**; no `SETUP_TOKEN` left in prod (`auditProductionEnv`); `production-env` test. |
|10| **Invitation acceptance** | `/api/organisations/invitations/accept`, `POST /api/organisations/invitations/accept`; `organisation_invitations`; `app_org_accept_invitation` SECURITY DEFINER (signed token; membership; active; **`email` match**; `role` restricted; `app_resolve_user_org`; `app_platform_admin_ensure_self`?no); **expired**→reject; **revoked**→reject; replay→reject; no cross-tenant. `tests/pg/m25`, `organisation-access`. |
|11| **Expired invitations** | `expiresAt`/`expires_at` checked in `app_org_accept_invitation`; reject. |
|12| **Revoked invitations** | `status='revoked'`/deleted; `DELETE .../invitations/[id]`; reject. |
|13| **Account status changes** | `banned` checked `getCurrentUser` (`u.banned→null`) + `app_user_role` (`not banned`) + `app_current_org_id` + `app_*_assert`. `admin` plugin ban/unban. **banned user fails closed (tested).** |
|14| **Banned users** | `u.banned`→no session; `app_user_role` null; `app_platform_admin_assert` rejects; `app_create_organisation` rejects; tested. |
|15| **Role changes after login** | org role from `organisation_members.role` per request (`resolveActiveOrganisation`→`app_resolve_user_org`); global `user.role` re-read; `app_user_role` DB-read; **no cached client role trusted**; `getCurrentUser` `isRole` else `viewer`. Org-switch re-validates. |
|16| **Organisation switching** | `POST /api/organisations/switch`→`switchActiveOrganisation`→`validateOrganisationMembership` before writing `session.activeOrganisationId` via `meptor_auth` `eq(id,sessionId)+eq(userId)`; `resolveActiveOrganisation` falls back to default only if valid; **invalid stored org→fallback**; no client-supplied org without verification; `app_current_org_id` re-checks membership+active. `expectedOrganisationId` on PATCH → **409** if changed. |
|17| **Simultaneous sessions** | independent `session` rows; per-request verify; no session-id-from-client; `getSessionCookie`+`getAuth().api.getSession`. |

## Session fixation / bypass / IDOR / open-redirect / CSRF / server-verify
- **Session fixation:** server-generated session id on sign-in; no session-id-from-client; sign-out deletes; no anonymous→auth reuse. 
- **Authentication bypass:** no; `getCurrentUser` from `getAuth().api.getSession`; `banned`; not trusting proxy-only; `proxy` "optimistic only" + server re-check; no `app.user_id` fallback; no PGlite-in-prod. 
- **IDOR:** org-scoped + RLS + `validateOrganisationMembership`; object-level; `app_assigned_*`; not cross-tenant. (see `06`) 
- **Open redirects:** `/login?next=`, `callbackURL`, `proxy` `/login?next=pathname`; sanitised; no external `Location`. `api-security-check`. 
- **CSRF:** Better Auth `MISSING_OR_NULL_ORIGIN`→**403** without `Origin`; trusted origins; `SameSite=Lax`; `form-action 'self'`; `Origin` check. Cross-origin POST test. 
- **Missing server-side verification:** every action/route re-checks; no client-only. 
## Sensitive auth state exposure
- No `localStorage`/`sessionStorage` token; session in **HttpOnly** cookie; not in JS-readable storage; `getSessionCookie`. 
- **P9-INFO-SESSION-TOKEN (Informational):** `/api/auth/get-session` (Better Auth) returns `session.token` in the JSON body when authenticated. **Not replayable:** raw token as cookie/bearer → `get-session` null + `/api/organisations/*` **401**; the **signed cookie** (`token.signature`, signature=HMAC `BETTER_AUTH_SECRET`, `__Secure-`, HttpOnly) is required; already-authenticated caller already has it. CSP + SameSite=Lax + no XSS sink reduce risk. Recommend (hardening) Better Auth `redactToken`/not returning `session.token` if not needed. **Not a confirmed exploitable finding.** 
## P9-INFO-HEALTH (Informational, operational)
`/api/health`,`/api/health/live`,`/api/health/ready` route handlers don't require auth BUT `proxy` middleware blocks unauthenticated `/api/*` not in PUBLIC → **401**; no data leak; readiness returns `not_ready`/503 no internals. **Monitoring liveness may need `proxy` PUBLIC for health paths; not a security vuln.** 
## Limits / not tested
Brute-force/lockout attack (forbidden); production rate-limit table contents; real email delivery; production `__Secure-` over real HTTPS (code-asserted + `auditProductionEnv`); no authorised Vercel preview. Local app on `http` (Secure off locally, asserted in prod). 
