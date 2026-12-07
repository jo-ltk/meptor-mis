# API Rate-Limit Coverage

**Source:** `src/lib/rate-limit.ts`, `app_rate_limits` (`0032`), `auth.ts`, routes. `enforceRateLimit`. **Better-Auth separate DB rate limit retained.** Webhook not rate-limited by app (DB idempotency). 

## `rate-limit.ts`
Atomic `INSERT...ON CONFLICT` `app_rate_limits`; reset window if `window_start<=now-window`; `count<=limit→allowed`; `429`+`retry-after`; trusted namespaced keys (`billing:user:<id>:org:<org>`, server-side `user.id`+`membership.organisationId`, never raw caller id/org; `clientIp` uses `x-vercel-forwarded-for`/`x-forwarded-for` first + Vercel-overwrite); no org-bypass; no shared-global incorrect; `app_rate_limits_app`; `app_rate_limits` no org-RLS (not tenant data); cleanup recommended; retention. **No caller-id trust. No organisation-ID bypass.** 

## Better Auth (`auth.ts`, prod, DB `rate_limit`, window 60 max 100)
`/sign-in/email` **5/min/address**; `/request-password-reset` **3/5min**; `/reset-password` **5/5min**; `twoFactor.accountLockout` 5/900s; `AUTH_SIGNIN_RATE_LIMIT_MAX` test-only + prod-forbidden; `ipAddressHeaders`. No user-enumeration. 

## Route inventory + classification + policy
| Route | Class | Policy |
|---|---|---|
| `/api/auth/*` sign-in/reset | public auth | Better-Auth `rateLimit` + lockout + `MISSING_OR_NULL_ORIGIN` |
| `/api/organisations` POST onboarding; `/api/organisations/current/invitations` POST; `/api/organisations/invitations/accept` | authenticated/org | **app-rate-limit recommended** (onboarding/invites); auth + org + `org:invitations:manage` + `app_org_accept_invitation`; **not app-limited now** |
| `/api/organisations/switch` | authenticated | membership revalidate; recommended; not app-limited |
| **`POST /api/organisations/current/billing/subscription`** | org + platform billing | **`enforceRateLimit billing:user:id:org 10/60`** + `canOrg org:members:manage` + membership + (P9-RBAC-BILLING-001) |
| `/api/organisations/current/billing/*` GET | org | membership; recommended read limits |
| `/api/platform/*` platform-admin | platform-admin | `requirePlatformAdmin`+`app_platform_*`; **app-rate-limit recommended**; not app-limited now; A-05 |
| `/api/platform/billing/plans` POST/PUT; `/api/platform/organisations/[id]/status` | platform-admin financial/admin | requirePlatformAdmin; **app-rate-limit recommended**; not app-limited |
| `/api/imports*`; `PUT /api/storage/upload` | org + `imports:manage` | auth+org+`verifyUploadToken`+`maxUploadMb`+`maxImportRows`+`bodySizeLimit`; **app-rate-limit recommended**; not app-limited |
| `/api/exports/[report]`; `/api/business-development/invoices/[id]/pdf`; `/api/imports/[id]/*` | org + `reports:export`/`bd` | auth+org; no-store; **app-rate-limit recommended for expensive exports**; not app-limited |
| `/api/business-development/*` financial | org + `bd:*` | RLS+`canOrg`; `app_assigned_*`; recommended; not app-limited |
| `/api/assistant` | authenticated | `requirePermission`; **app assistant `rate-limit`**; `OPENROUTER` no AI fallback; data-only |
| `/api/organisations/current/members*`,`invitations*`,`integrations*` | org admin | `canOrg org:members/invitations/settings:manage`; recommended; not app-limited |
| `/api/webhooks/razorpay` | **webhook** | **NOT app-rate-limited**; HMAC+`x-razorpay-event-id`+`app_webhook_claim_event ON CONFLICT`+`app_webhook_mark_event`; retries not blocked; **correct exemption** |
| `/api/health*` | public/health | no data; proxy auth note; not app-limited |
| `/api/storage/local`; `/api/template` | public/auth | `/api/storage/local` PUBLIC; org-prefix+token; `nosniff`; recommended; not app-limited |
| `/api/auth/*` admin user ops | platform/global admin | Better-Auth `adminRoles`; `app_user_role` DB; `admin` plugin `MISSING_OR_NULL_ORIGIN`; recommended app-limit; not app-limited |

## What's applied
**`enforceRateLimit` applied to billing POST** (`billing:…10/60`,429+retry-after). **Better-Auth** auth. **Assistant** rate-limit. 

## Added in Milestone 3 (2026-12-06)
`rateLimitedResponse()` (src/lib/rate-limit.ts) now guards: `GET /api/exports/[report]` (30 per 60 s per user and organisation), `POST /api/organisations/current/invitations` (20 per 10 min per administrator and organisation; each call sends e-mail) and `POST /api/organisations` (5 per hour per user). Keys come from server-side identity only. Still not limited: other organisation reads, platform admin routes, import actions (size-capped instead), health.

## Remaining coverage (not silently done)
The requirement says prioritise. **Not every route has `enforceRateLimit`.** `rate-limit.ts` + `app_rate_limits` ready; add `enforceRateLimit(trustedKey,limit,window)` to onboarding/invitations/platform/import/export/search/financial. **Not added blindly.** Platform-admin app-level + DB. Webhook exempt. 

## Concurrency/atomic/429/Retry-After
Atomic SQL; expiry; `429` `{error}` + `retry-after`. **Tests** `tests/phase9...`/`app_rate_limits`. **No webhook interference.** 

## Accepted note
`app_rate_limits` `USING(true)` but app has only granted + no org data + `REVOKE PUBLIC`; trusted keys; recommend RLS per-key in prod hardening + cleanup. 
