# Environment Configuration Matrix

**No secret values.** Presence + safe validation only. Sourced from actual `process.env` reads + `auditProductionEnv` + `src/db` + `auth` + billing + storage + sentry. Local-dev fallbacks are NOT used in production. 

## Required production (auditProductionEnv `error`)
| Variable | Required | Scope | Purpose | Format | Rotation |
|---|---|---|---|---|---|
| `DATABASE_URL` | prod | server-only | app runtime `meptor_app` PostgreSQL (Supavisor session pooler; not pglite/owner/superuser; not :6543) | `postgresql://meptor_app…` | rotate password; no logs |
| `AUTH_DATABASE_URL` | prod | server-only | `meptor_auth`, distinct from `DATABASE_URL`, not :6543 | `postgresql://meptor_auth…` | rotate |
| `DATABASE_MIGRATION_URL` | migrations only | **not on web**; server-only | owner `meptor_migrator` for `pnpm db:migrate`; `AUTO_MIGRATE` not prod | `postgresql://meptor_migrator…` | rotate; trusted machine only |
| `WEBHOOK_DATABASE_URL` | prod | server-only | `meptor_webhook`, no tables, `app_webhook_*`, prod `getWebhookDb()` requires | `postgresql://meptor_webhook…` | rotate |
| `DATABASE_IDENTITY_HMAC_KEY` | prod | server-only | HS256 DB identity key, hex ≥32 bytes even; registered in `identity_verification_keys`; not app-readable | `[a-f0-9]{64,}` even | rotate key + DB row (`kid`); keep old during transition |
| `DATABASE_IDENTITY_KEY_ID` | prod (default v1) | server-only | `kid`, `^[A-Za-z0-9_-]{1,64}$`, matches DB key row | `v1` | rotate with key |
| `INTEGRATIONS_ENCRYPTION_KEY` | **prod required** (P9.2) | server-only | AES-256-GCM integration secret key; key-separated; no `dev-only` prod; `primaryEncryptionKey` | ≥32 chars not placeholder | rotation-compatible decrypt; re-encrypt |
| `BETTER_AUTH_SECRET` | prod | server-only | Better Auth session/cookie + `sanitizeAuthLog`; ≥32; not test; `assertSecureBaseUrl` | `openssl rand -base64 32` | rotate (invalidates sessions); no logs |
| `BETTER_AUTH_URL` | prod | public URL | site root https; no path; `assertSecureBaseUrl` prod https non-localhost; `secureCookies`+`__Secure-` | `https://…` | n/a |
| `PLATFORM_ADMIN_EMAILS` | **prod required non-empty** (P9.2/A-05) | server-only | platform-admin allowlist; `isPlatformAdmin` + `auditProductionEnv`; DB `platform_admins`+`role=admin` | comma emails | edit carefully; no logs |
| `STORAGE_DRIVER=supabase` | prod | server-only | `SUPABASE_*` storage; not local disk | `supabase` | n/a |
| `SUPABASE_URL` | prod (supabase) | server-only + CSP origin | https `<ref>.supabase.co` | https | n/a |
| `SUPABASE_SERVICE_ROLE_KEY` | prod (supabase) | **server-only secret** | storage; not `NEXT_PUBLIC_*`; `auditProductionEnv` | secret | rotate; no logs |
| `SUPABASE_STORAGE_BUCKET` | prod (supabase) | server-only | `mis-imports`; private | name | n/a |
| `NEXT_PUBLIC_SENTRY_DSN` | optional | **public** | Sentry ingest (not secret); empty disables; `beforeSend`; `auditProductionEnv` no `NEXT_PUBLIC_*SECRET` | DSN URL | n/a |
| **Razorpay (if billing):** `RAZORPAY_KEY_ID`/`PAYMENT_PROVIDER` | when enabled | key id public-ish / `razorpay` | test vs live! `RAZORPAY_MODE` | not print secrets | rotate |
| `RAZORPAY_KEY_SECRET` | when enabled | **server-only secret** | API secret; never to client; `PAYMENT_PROVIDER` | secret | rotate; no logs |
| `RAZORPAY_WEBHOOK_SECRET` | when enabled | **server-only secret** | webhook HMAC-SHA256 raw body; `RZP_WEBHOOK_SECRET`/`RAZORPAY_WEBHOOK_SECRET`; `meptor_webhook`; **no live in this task** | secret | rotate; no logs |
| `RESEND_API_KEY` | required for email | server-only secret | password reset, invitations and demo-request notification via Resend SDK; missing/invalid email config is reported by variable name on `/api/health/ready` (`email`/`emailProblems`) and the demo-requests admin page | secret | rotate; no logs |
| `MAIL_FROM` | required for email | server-only | password-reset + invitation sender on a Resend-verified domain (`onboarding@resend.dev` rejected in production); falls back to `DEMO_REQUEST_FROM_EMAIL` | email or `Name <email>` | n/a |
| `DEMO_REQUEST_TO_EMAIL` | required for demo notifications | server-only | business inbox for persisted demo/licence request notifications; `sendEmail` recipient | email | n/a |
| `DEMO_REQUEST_FROM_EMAIL` | required for demo notifications | server-only | verified Resend sender; `onboarding@resend.dev` is for development only; falls back to `MAIL_FROM` | email or `Name <email>` | n/a |
| `OPENROUTER_API_KEY` | optional (assistant) | server-only secret | no AI mode allowed; `OPENROUTER_BASE_URL` https; `OPENROUTER_ALLOW_PAID_MODELS`; not `NEXT_PUBLIC_*`; `beforeSend` scrubs | secret | rotate; no logs |

## `auditProductionEnv` checks
Rejects pglite/owner/superuser DB; requires `meptor_app`/`meptor_auth`; `DATABASE_IDENTITY_*`; **`INTEGRATIONS_ENCRYPTION_KEY`** (P9.2); `BETTER_AUTH_*`; https `BETTER_AUTH_URL`; **`PLATFORM_ADMIN_EMAILS` non-empty** (P9.2); removes `SETUP_TOKEN`; `DATABASE_MIGRATION_URL` not on web; `AUTO_MIGRATE` not prod; `AUTH_SIGNIN_RATE_LIMIT_MAX` prod-forbidden; no `NEXT_PUBLIC_*SECRET`; no test envs (`TEST_DATABASE_*`,`MIS_ENVIRONMENT`,`LOCAL_BACKUP_*`,`BACKUP_*`...); `STORAGE_DRIVER=supabase`; etc. `pnpm env:check`. 

## Non-required / optional
`AUTH_COOKIE_PREFIX`,`DATABASE_PREPARE`,`DATABASE_POOL_MAX`,`AUTH_DATABASE_POOL_MAX`,`WEBHOOK_DATABASE_POOL_MAX`,`VERCEL*`,`NEXT_PUBLIC_APP_URL`,`MEPTOR_CLIENT_PROFILE`,`OPENROUTER_*`,`MAIL_FROM`,`RESEND_API_KEY`,`DEMO_REQUEST_TO_EMAIL`,`DEMO_REQUEST_FROM_EMAIL`,`AUTO_MIGRATE`(not prod),`MIGRATIONS_DIR`,`STORAGE_LOCAL_DIR`(not supabase),`SETUP_TOKEN`(removed prod). 

## Matrix by environment (values NOT shown)
| Env | scope | notes |
|---|---|---|
| Local dev | `.env.local` | PGlite allowed (non-prod); local storage; throwaway keys; `SETUP_TOKEN`; not production-asserted |
| Test | `.env.test.local` | disposable `meptor_mis_test`, `meptor_*`, `pg-test`,`e2e`; no prod; no secrets in reports |
| Disposable staging | isolated PG + test Razorpay + staging secrets + `meptor_*` | before ZAP active / restore |
| Vercel preview | isolated; preview secrets; test Razorpay; no prod DB; `VERCEL`; `assertSecureBaseUrl` https preview | **not created/deployed here; no preview URL guessed** |
| Production | above required + `auditProductionEnv` + Vercel secrets + `meptor_*` + no test envs + no `DATABASE_MIGRATION_URL` on web + no local fallbacks | **human-applied; NOT modified here** |

## Secret protection
No values printed; no `.env` copied; `.env.test.local`/`.env.production.local` untracked + gitignored + not in reports; `auditProductionEnv` no echo; `sanitizeAuthLog`/`redact`/Sentry `beforeSend`. 
