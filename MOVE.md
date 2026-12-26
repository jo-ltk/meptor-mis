# Moving Meptor MIS to an always-on server

From Vercel + Supabase to Cloudways Velocity (Bangalore): one Node 24 server and standard PostgreSQL 17 or newer. More background: [MEPTOR-HOSTING-PORTABILITY.md](MEPTOR-HOSTING-PORTABILITY.md).

**Order:** 1 new database and roles → 2 rehearsal with a copy → 3 maintenance window: stop writing, last backup, restore → 4 check → 5 change DNS → 6 keep the old site for two weeks.

**App.** `pnpm install --frozen-lockfile` (all packages: the build needs `tailwindcss` and `shadcn`), `pnpm build`, `pnpm start`, under a process manager that restarts it. Host-only code is in `src/lib/hosting.ts`; Supabase-only code is in `src/lib/storage.ts` and the pooler part of `src/db/index.ts`. `vercel.json` can go.

**Env names.** Same values as today, never new ones: `DATABASE_IDENTITY_HMAC_KEY`, `DATABASE_IDENTITY_KEY_ID`, `BETTER_AUTH_SECRET`, `INTEGRATIONS_ENCRYPTION_KEY`. New values: `DATABASE_URL`, `AUTH_DATABASE_URL`, `WEBHOOK_DATABASE_URL`, `DATABASE_POOL_MAX`, `AUTH_DATABASE_POOL_MAX`, **`TRUSTED_IP_HEADER=x-real-ip`**. As today: `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL`, `AUTH_COOKIE_PREFIX`, `STORAGE_DRIVER`, `SUPABASE_*`, `PLATFORM_ADMIN_EMAILS`, `RESEND_API_KEY`, `MAIL_FROM`, `DEMO_REQUEST_*`, `OPENROUTER_*`, `GROQ_API_KEY`, `GOOGLE_CLIENT_*`, `LICENCE_*`, `NEXT_PUBLIC_*`, `PAYMENT_PROVIDER`, `RAZORPAY_*`. Never on the server: `DATABASE_MIGRATION_URL`, `SETUP_TOKEN`.

**Database roles.** `meptor_migrator` owns the tables and is used only for migrations. `meptor_app`, `meptor_auth` and `meptor_webhook` run the app; none is a superuser, an owner or has BYPASSRLS. Create them **before** the restore: `docs/production/01-create-roles.sql` (change the database name in it) and `04-webhook-and-platform-admin-roles.md`. After the restore run `03-grants-after-migration.sql` without its last two lines (they name Supabase roles), then `04-verify.sql`.

**RLS.** Comes with the restore. Prove it with `docs/production/PROOF-tenant-isolation.sql`. `PROPOSED-force-rls.sql` is optional and needs approval.

**Extensions.** `pg_trgm` (search indexes). `pgcrypto` is created by an old migration; the app does not use it.

**Pool size.** Off Vercel the default is 1 connection for the whole app, so all users would wait in one line. Start with `DATABASE_POOL_MAX=3` and `AUTH_DATABASE_POOL_MAX=2`. The code allows 3 at most for a direct connection (`poolMax` in `src/db/index.ts`); measure, then raise that limit in its own change.

**Nginx.** TLS, HTTP/2, and `client_max_body_size 12m` (or the upload limit in Settings, if higher). For the app: `proxy_http_version 1.1`, `proxy_set_header Host $host`, `X-Real-IP $remote_addr`, `X-Forwarded-For $remote_addr`, `X-Forwarded-Proto $scheme`, and an empty `X-Vercel-Forwarded-For`. Without these a visitor can fake an address and get around the sign-in limit. The app sends `X-Accel-Buffering: no`, so pages and assistant answers arrive in parts; do not switch that off, and allow 120 seconds (`proxy_read_timeout`) for imports.

**Files.** Easiest: keep `STORAGE_DRIVER=supabase` at first; it works from any server. Later `local`, with `STORAGE_LOCAL_DIR` outside the app folder and in the backup. Keep the paths as they are (`imports/<organisation>/YYYY/MM/…`, older ones without the organisation, and `branding/…`).

**Cron.** None in the app. The nightly backup is a GitHub Action (`supabase-backup.yml`): point its database secret to the new server.

**Webhooks.** Razorpay: change the address to `https://<domain>/api/webhooks/razorpay`, only if payments are switched on. Google sign-in: add the new redirect address if the domain changes.

**Backup.** Nightly `pg_dump` of the schemas `public` **and** `drizzle`, encrypted, on another machine, plus the files. Restore one before the move and compare row counts: [docs/BACKUP_RESTORE.md](docs/BACKUP_RESTORE.md).

**Check.** `/api/health/ready` says ready; sign in with 2FA; compare Dashboard, Monthly and Income figures with the old site; save, import, PDF, assistant; a second organisation sees nothing of the first.

**Rollback.** Before anyone saves on the new server: point DNS back (set its TTL to 300 seconds a day earlier). After that, new records live only there: dump the new database and restore it to Supabase first.

**Texts to change.** Privacy, terms and landing pages (`Ownership.tsx`, `Pricing.tsx`) and the backup page name Vercel or Supabase.
