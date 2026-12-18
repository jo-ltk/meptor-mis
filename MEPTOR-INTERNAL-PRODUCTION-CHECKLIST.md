# MEPTOR Internal Production Checklist

**Application:** Meptor MIS  
**Version:** main @ d0299fe  
**Date:** 17 Dec 2026  
**Purpose:** Minimum safety verification before entering real employee/business data  

## A. Production database connectivity

- [ ] Verify `DATABASE_URL` points to active Supabase project  
- [ ] Verify `AUTH_DATABASE_URL` points to auth role database  
- [ ] Run `pnpm db:migrate` from trusted machine (never Vercel) — confirm head is 0050  
- [ ] Run `pnpm schema:check` — schema compatible with migration head  
- [ ] Verify RLS is active on all relevant tables (`organisation_members`, `organisation_invitations`, `bd_invoices`, `bd_payment_allocations`, etc.)  
- [ ] Confirm database password is current (not stale vs live project)  

## B. Production authentication

- [ ] Verify `BETTER_AUTH_SECRET` ≥ 32 characters  
- [ ] Verify `BETTER_AUTH_URL` uses `https` with site root  
- [ ] Verify `GOOGLE_CLIENT_ID`/`SECRET` authorised for `<BETTER_AUTH_URL>/api/auth/callback/google`  
- [ ] Verify `PLATFORM_ADMIN_EMAILS` non-empty (for platform pages in production)  
- [ ] Test sign-in with a valid employee account  
- [ ] Test sign-out; verify session cleared  
- [ ] Test protected page access without auth → redirect to `/login`  

## C. Correct environment variables

- [ ] `DATABASE_URL` — session pooler, port 5432, correct role  
- [ ] `AUTH_DATABASE_URL` — auth role, different URL from DATABASE_URL  
- [ ] `DATABASE_IDENTITY_HMAC_KEY` — present and matching key id  
- [ ] `DATABASE_IDENTITY_KEY_ID` — present  
- [ ] `INTEGRATIONS_ENCRYPTION_KEY` ≥ 32 chars (if integrations enabled)  
- [ ] `STORAGE_DRIVER=supabase`  
- [ ] `SUPABASE_URL` — production project ref  
- [ ] `SUPABASE_SERVICE_ROLE_KEY` — production service role key  
- [ ] `SUPABASE_STORAGE_BUCKET=mis-imports` (or correct bucket name)  
- [ ] Optional: `RESEND_API_KEY` + `MAIL_FROM` (forgot password, invitations)  
- [ ] Optional: `OPENROUTER_*`, `DEMO_SIGNUP`, `MEPTOR_CLIENT_PROFILE`  
- [ ] NOT set: `DATABASE_MIGRATION_URL`, `SETUP_TOKEN` (after first admin), `AUTO_MIGRATE=true`, `MIS_FEATURE_INTEGRATIONS`, `LOCAL_BACKUP_ENABLED`, test/demo variables  

## D. Storage access

- [ ] Verify Supabase storage bucket `mis-imports` exists and is accessible  
- [] Test file upload via UI  
- [] Test file download via UI  
- [] Test storage backup via `pnpm storage:backup`  
- [] Verify backup manifest hashes (SHA-256)  

## E. Employee permissions

- [ ] Verify organisation-level permission model works  
- [ ] Test that user from Org A cannot read Org B data (RLS)  
- [ ] Test role-based access: employee, manager, admin, owner have correct scope  
- [ ] Test that `bd:finance` role can access financial APIs  
- [ ] Test that view-only roles cannot modify records  

## F. Organisation isolation

- [ ] Create two test organisations  
- [ ] Verify user in Org A cannot read/write Org B data  
- [ ] Verify organisation switcher works correctly  
- [ ] Verify each organisation has independent settings (currency, fiscal year, data mode, AI enabled)  

## G. Existing database migrations

- [ ] Confirm migration head is 0050 in `drizzle.__drizzle_migrations` journal  
- [ ] Verify migrations 0035–0050 are additive only (no destructive statements)  
- [ ] Run `pnpm db:migrate` dry-run/plan first (never on shared DB without backup)  
- [ ] Backup database before running any migrations on shared environments  

## H. Reliable database backup

- [ ] Confirm `production-backup` GitHub environment exists with secrets:  
  - `SUPABASE_DB_URL` (current, matching live project password)  
  - `BACKUP_ENCRYPTION_PASSPHRASE` (≥ 24 chars, from password manager)  
  - `SUPABASE_SERVICE_ROLE_KEY`  
  - `SUPABASE_URL`  
- [x] Confirm last successful backup run (date and artifact checksum) - run 50116147989, 17 Dec 2026 17:38 UTC, DB archive SHA-256 0c17799d...ced74  
- [x] Artifacts not expired (17 Dec artifacts expire 16 Jan 2027)  
- [x] Test restore procedure: decrypt, restore into a disposable database, compare row counts (0 mismatches, policies 192/192) - done by the workflow  

## I. Reliable storage backup

- [x] Confirm storage backup job runs nightly (GitHub Actions `supabase-backup.yml`; daily 20:17 UTC; manual run green)  
- [x] Verify backup includes `mis-imports` bucket files + branding logos (68 files, manifest verified)  
- [x] Test manual backup dispatch and confirm green (run 50116147989)  
- [x] Verify restore test passes (decrypt round-trip checksum)  

## I. Recovery instructions

- [ ] Documented step-by-step restore procedure for database (from encrypted artifact)  
- [ ] Documented step-by-step restore procedure for storage (from backup artifact)  
- [ ] Both procedures tested successfully in staging-like environment  
- [ ] Procedures include: download artifact → decrypt with passphrase → verify SHA-256 → restore to new project/database  

## J. Correct Vercel deployment configuration

- [ ] Verify Vercel production domain serves the application correctly  
- [ ] Verify `vercel.json` has correct rewrite rules (if any)  
- [ ] Verify environment variables in Vercel match required set (see Section C)  
- [ ] Verify `MIS_FEATURE_INTEGRATIONS` is **unset** in production (hidden by default)  
- [ ] Verify no secrets stored in Vercel env (by design — dashboard hides sensitives)  
- [ ] Check previous deployment is available for instant rollback (Vercel dashboard → Rollback)  

## K. Final acceptance criteria (tick each)

- [ ] Employees can log in successfully  
- [ ] Dashboard loads correctly  
- [ ] All essential navigation works  
- [ ] All required employee-facing features work  
- [ ] CRUD operations work and persist  
- [ ] Required APIs work correctly  
- [ ] No unexpected HTTP 500 errors occur in tested workflows  
- [ ] Validation errors are handled properly  
- [ ] No broken buttons or dead interactions remain in the employee scope  
- [ ] No major responsive UI defects remain  
- [ ] Mobile forms and tables are usable  
- [ ] Dashboard and navigation performance are acceptable  
- [ ] Search and filters work  
- [ ] Reports and exports are accurate  
- [ ] Payments and financial calculations are correct wherever used  
- [ ] Multiple employees can work simultaneously  
- [ ] Permissions and organisation isolation work  
- [ ] Loading and error states are reliable  
- [ ] Production database and storage connectivity are verified  
- [ ] A usable backup and recovery process exists  
- [ ] Typecheck passes  
- [ ] Lint passes without new errors  
- [ ] Relevant unit, integration and browser tests pass  
- [ ] Production build passes  

## L. Authorisation required before deployment

| Item | Authorisation needed | By whom |
|---|---|---|
| Staging deploy | unpause staging Supabase; fix backup secret; authorise storage-backup commit; re-auth Vercel CLI; env audit | Owner |
| Production env audit | run `pnpm env:check` against exported Vercel values | Owner |
| Database migration | run `pnpm db:migrate` from trusted machine; back up first | Owner (trusted machine) |
| Backup environment confirmation | confirm `SUPABASE_DB_URL` secret + storage keys | Owner |
| Production deployment | final deploy after all above complete | Owner (after all gates closed) |

---

**Status:** Ready for internal office use **pending** staging deployment and production environment verification (owner-authorised steps above).