# Meptor MIS — Staging release checklist (prepare-only; nothing executed)

Owner-authorised steps, in order. Stop before production until every staging box passes. Local gates are already green (`MEPTOR-TEST-AND-VERIFICATION-RESULTS.md`); this checklist covers deployment-side verification only.

## 0. Freeze the candidate

- [ ] Review/commit this session's diff (12 files listed in `MEPTOR-FINAL-ENGINEERING-AUDIT.md`) from a clean worktree of the reviewed commit — never deploy from the shared dirty folder (`docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`).
- [ ] On that worktree re-run: `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm audit`.

## 1. Staging database (isolated credentials only)

- [ ] Confirm target identity (project ref + database name) — must not be production.
- [ ] Take/verify a backup first (Supabase dashboard backup or the nightly job artifact).
- [ ] Read applied migrations: `select tag from drizzle.__drizzle_migrations order by id;` — expect some subset of 0000–0050 pending.
- [ ] Apply pending migrations from a trusted machine with the owner/migrator URL in `DATABASE_MIGRATION_URL` (never on the web server): `pnpm db:migrate`. 0050 is additive `IF NOT EXISTS` indexes; safe on populated tables (for very large tables, pre-create `CONCURRENTLY`).
- [ ] Do **not** change `DATABASE_IDENTITY_HMAC_KEY` / `DATABASE_IDENTITY_KEY_ID` on an existing database.
- [ ] Run `pnpm test:pg` + `pnpm test:e2e:pg` only if a disposable `meptor_mis_test` is provisioned on staging infra (guarded; refuses otherwise).

## 2. Staging environment variables (names only — values stay in Vercel)

Required (audit enforces): `DATABASE_URL` (role `meptor_app`, session/direct port 5432 — **not** 6543), `AUTH_DATABASE_URL` (role `meptor_auth`, different URL), `DATABASE_IDENTITY_HMAC_KEY` (hex ≥64), `DATABASE_IDENTITY_KEY_ID`, `BETTER_AUTH_SECRET` (≥32), `BETTER_AUTH_URL` (https site root), `PLATFORM_ADMIN_EMAILS` (non-empty), `INTEGRATIONS_ENCRYPTION_KEY` (≥32), `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`. Optional: `RESEND_API_KEY`+`MAIL_FROM`, `OPENROUTER_*`, `NEXT_PUBLIC_SENTRY_DSN`, `DEMO_SIGNUP=on`, `MEPTOR_CLIENT_PROFILE` (unset for full app).

Must **not** be set: `DATABASE_MIGRATION_URL`, `SETUP_TOKEN` (after first admin), `AUTO_MIGRATE=true`, `AUTH_SIGNIN_RATE_LIMIT_MAX`, `MIS_FEATURE_INTEGRATIONS`, `LOCAL_BACKUP_ENABLED`, test/demo variables. Google (if used): redirect URI `<BETTER_AUTH_URL>/api/auth/callback/google`, `NEXT_PUBLIC_GOOGLE_SIGNIN` matching (build-time; redeploy after change).

- [ ] Export staging values to a file outside the repo; run `pnpm env:check <file>` → expect 0 errors.
- [ ] `pnpm storage:check` with Supabase env in shell → bucket reachable, private.
- [ ] Sentry/Resend/OpenRouter optional values present as intended.

## 3. Deploy staging + smoke (all must pass)

- [ ] Sign in/out; MFA enrol + recovery-code sign-in; wrong-password rejection.
- [ ] Organisation switch; Organisation page shows Overview/Members/Invitations only; no Integrations/Backups menu entries; `?tab=payments` → Overview.
- [ ] Recruitment: candidate create/edit/archive, employer + HR lead create, Excel import (valid + rejected rows download as admin, 403 as viewer).
- [ ] Weekly + Monthly MIS figures spot-check; one export (xlsx) opens and reconciles.
- [ ] BD: company→enquiry→quotation (send/accept)→work order→invoice (PDF download)→payment partial→later allocation→over-allocation refused message; outstanding balances correct on invoice + company balance pages.
- [ ] Customise dashboard → Save → Reload persists.
- [ ] Viewer account read-only (create attempts 403 server-side).
- [ ] Mobile viewport pass (390px): navigation reachable, dialogs fit, touch targets ≥40px.
- [ ] Logs clean of secrets; no `[api] unhandled error` spikes; DB errors visible in Vercel/Sentry.

## 4. Measure on staging

- [ ] Lighthouse (mobile + desktop presets, 3 runs/route): `/`, `/login`, `/get-started` — record in `MEPTOR-LIGHTHOUSE-OPTIMIZATION-REPORT.md` (append staging section).
- [ ] Server timing: `/dashboard`, BD dashboard, Weekly MIS (Vercel→Supabase round trips) — compare with local statement counts; investigate any route >2s TTFB.
- [ ] Confirm nightly backup run green (GitHub Actions `production-backup` environment) and storage backup artifact present.

## 5. Production gate (separate authorisation)

- [ ] All staging boxes pass; blockers in `MEPTOR-REMAINING-ISSUES.md` accepted or closed.
- [ ] Production env audited (`env:check`, 0 errors); production backup verified; migration list reviewed against production journal.
- [ ] Deploy from clean worktree; leave `MIS_FEATURE_INTEGRATIONS` unset; rollback = revert deploy (no schema rollback needed unless migrations ran — see operations guide).
- [ ] Post-deploy smoke = section 3 list against production, read-only first.
