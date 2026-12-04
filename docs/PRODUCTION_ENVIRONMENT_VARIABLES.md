# Production Environment Variables

Validate production environment variables before deployment with `pnpm env:check` (`src/lib/release/production-env.ts`).

## Required Server-Only Variables

| Variable | Purpose | Notes |
| --- | --- | --- |
| `DATABASE_URL` | App PostgreSQL connection | Must use restricted role `meptor_app` on session pooler (port `5432`). |
| `AUTH_DATABASE_URL` | Better Auth PostgreSQL connection | Must use restricted role `meptor_auth` (distinct from `DATABASE_URL`). |
| `DATABASE_IDENTITY_HMAC_KEY` | RLS identity HMAC key | Hexadecimal key >= 32 bytes (64+ hex chars), matching DB verification-key table. |
| `BETTER_AUTH_SECRET` | Session signing secret | >= 32 chars, generated via `openssl rand -base64 32`. |
| `BETTER_AUTH_URL` | Public site root URL | Must be `https://...` (no trailing path). |
| `STORAGE_DRIVER` | File storage backend | Must be `supabase` on Vercel. |
| `SUPABASE_URL` | Supabase project URL | `https://<project-ref>.supabase.co`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Storage server key | Server-only secret. |
| `RAZORPAY_KEY_ID` | Razorpay API key ID | Use test key in staging; live key only in approved production. |
| `RAZORPAY_KEY_SECRET` | Razorpay API secret | Server-only secret. |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook signature secret | Server-only secret. |

## Forbidden in Production Runtime

- `DATABASE_MIGRATION_URL` (owner password belongs only on the migration operator machine)
- `AUTO_MIGRATE=true`
- `SETUP_TOKEN` (must be removed after initial admin setup)
- `TEST_DATABASE_*`, `DEMO_*`, `E2E_*`, `MIS_ENVIRONMENT`
- Any `NEXT_PUBLIC_*` variable containing `SECRET`, `SERVICE_ROLE`, `PASSWORD`, `TOKEN`, `DATABASE`, or `KEY`.
