# Database migration compatibility (Milestone 1, updated in Milestone 3)

Date: 2026-12-06 · Branch `feature/phase-8-production-readiness` @ `e8020e3` (+ uncommitted work).
Method: read-only SQL (`default_transaction_read_only = on`, catalog `SELECT`s only) through the runtime connection `DATABASE_URL` in `.env.local` (role `meptor_app`, remote Supabase pooler, host hash `48de33`). No credentials, URLs or business rows were printed or stored. Nothing was written to production.

## Verdict

**The current multi-tenant branch is NOT compatible with the production database.** The current source journal ships **0000–0041 (42 migrations)**. A prior catalog observation inferred production schema level **0016**, but the migration ledger was not readable and that observation is not a current production check. If `0016` is confirmed by the authorised DBA, the expected pending range is **0017–0041 (25 migrations)**. Confirm the project identity and actual ledger before relying on that range or applying anything. Promoting this source before the target schema is verified and migrated risks the earlier `42703 session.active_organisation_id` outage and missing organisation, invitation, integration, billing or rate-limit objects.

## What was directly observed (production catalog, runtime role)

| Check | Result |
|---|---|
| Server | PostgreSQL 17.12; session `transaction_read_only = on` |
| Role | `meptor_app` — not superuser, no `BYPASSRLS` |
| `public.organisations` / `organisation_members` | **absent** (0017) |
| `session.active_organisation_id` | **absent** — `session` has only id, user_id, token, expires_at, created_at, updated_at, ip_address, user_agent, impersonated_by (0018) |
| `organisation_invitations`, `organisation_integrations`, `subscription_plans`, `organisation_subscriptions`, `billing_*`, `app_rate_limits` | **absent** (0022, 0023, 0025, 0032) |
| Tables in `public` | 43, all with RLS enabled except `identity_verification_keys` (by design) |
| Latest-evidenced objects | `consultant_budgets`, `exchange_rates`, `hr_service_leads` (0016 client MIS); `app_guard_invoice_correction` (0015); `app_guard_lead_archive` (0014); `app_hmac_sha256` |
| Grants visible to `meptor_app` | DML (SELECT/INSERT/UPDATE/DELETE) on 42 tables, none on `identity_verification_keys` |
| Roles present | `meptor_app`, `meptor_auth`, `meptor_migrator`, plus Supabase system roles. **`meptor_webhook` and any platform-admin role do not exist** (needed by 0028–0030) |
| Policies | 126 policies in `public`; no organisation-scoped (0020) policies |

## What could NOT be observed (and why)

- **Applied Drizzle migration IDs and hashes** (`drizzle.__drizzle_migrations`): `permission denied for schema drizzle` for `meptor_app`. This is correct least-privilege behaviour, not a defect. The owner/migrator credential for production is not available to me (`.env.production.local` holds placeholder values, and I did not use any owner/superuser credential). So 0016 is an **inference from catalog objects**, not a read of the ledger.
- Grants held by `meptor_auth` and RLS policy bodies for other roles (the information schema only shows grants visible to the connected role).
- That host `48de33` is production is inferred from the runtime role names (`meptor_app`/`meptor_auth`) in `.env.local` and the project notes; I did not read any row to confirm.

### Run these manually (read-only) as the owner/migrator role

```sql
-- 1. Ledger: expect 17 rows (ids 1..17) if at 0016; 42 rows when fully migrated through 0041
select id, hash, created_at from drizzle.__drizzle_migrations order by id;
select count(*), max(created_at) from drizzle.__drizzle_migrations;

-- 2. Required organisation objects (0017, 0018, 0022, 0023, 0025, 0032)
select to_regclass('public.organisations')               as organisations,
       to_regclass('public.organisation_members')        as organisation_members,
       to_regclass('public.organisation_invitations')    as organisation_invitations,
       to_regclass('public.organisation_integrations')   as organisation_integrations,
       to_regclass('public.organisation_subscriptions')  as organisation_subscriptions,
       to_regclass('public.app_rate_limits')             as app_rate_limits;
select column_name from information_schema.columns
 where table_schema='public' and table_name='session' and column_name='active_organisation_id';

-- 3. RLS / policies on organisation tables
select c.relname, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and (c.relname like 'organisation%' or c.relname like 'billing_%');
select tablename, policyname, roles, cmd from pg_policies
 where schemaname='public' and (tablename like 'organisation%' or tablename like 'billing_%' or tablename like 'subscription%');

-- 4. Roles and grants (0028-0031 need meptor_webhook and a platform-admin function owner)
select rolname, rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname like 'meptor_%';
select grantee, table_name, privilege_type from information_schema.role_table_grants
 where table_schema='public' and grantee like 'meptor_%' order by 1,2,3;
select p.proname, p.prosecdef, p.proacl from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname like 'app\_%' escape '\';
```

Or, with the owner/migrator URL in an environment variable (never on the command line):
`pnpm schema:check --database-url-env OWNER_URL_VAR` → exit 0 compatible, 1 not compatible, 2 cannot read.

## Migration ledger vs this build

| Range | Content | In production? |
|---|---|---|
| 0000–0016 | init, RLS, BD, imports, identity, archive, invoice corrections, client MIS | yes (inferred) |
| 0017–0021 | organisation foundation, `session.active_organisation_id`, backfill, tenant RLS isolation, remove org fallback/defaults | **no** |
| 0022–0025 | invitations, integrations, invitation RLS, subscription billing | **no** |
| 0026–0031 | onboarding/webhook/platform-admin SECURITY DEFINER functions, billing RLS and least privilege, revoke PUBLIC execute | **no** (needs new roles `meptor_webhook`, platform admin) |
| 0032–0034 | `app_rate_limits`, subscription uniqueness, webhook period update | **no** |
| 0035 | configuration natural keys scoped to the organisation (stages, aliases, sources, lists, BD lists) | **no** |
| 0036 | keyset pagination indexes (organisation, sort key DESC, id DESC) on 8 lists | **no** |
| 0037 | `app_seed_organisation_defaults` SECURITY DEFINER function | **no** |
| 0038 | document numbers, payment idempotency keys, recruitment/income keys unique per organisation; `settings` gains `organisation_id` (backfill + copy per existing organisation, primary key `(organisation_id, key)`, restrictive tenant policy) | **no** |
| 0039 | `user` table directory scoped to yourself plus members of the active organisation (`app_is_org_member` SECURITY DEFINER boolean helper; policy `user_directory_select` replaced). Security fix M3-SEC-001 | **no** |
| 0040 | 8 partial indexes on foreign keys used by hot paths (`bd_work_orders.assignee_id`/`enquiry_id`, `bd_quotations.enquiry_id`, `bd_enquiries.lead_source_id`, `leads.source_id`/`created_batch_id`/`updated_batch_id`, `income_entries.related_lead_id`) | **no** |
| 0041 | Revokes older duplicate pending invitations for the same organisation/email, then adds a partial unique index enforcing one pending invitation per organisation/email. This changes invitation statuses as well as adding an index. | **not verified; do not infer staging or production application** |

Dependencies that make this a staged, not a one-click, migration: 0019 backfills every existing row into an organisation; 0020/0021 turn on tenant isolation and remove defaults (a row without `organisation_id` becomes invisible); 0026–0031 reference roles that must exist first; `docs/production/03-grants-after-migration.sql` must run after migrating. Order stays: backup → build `--skip-domain` → migrate + grants → `schema:check` against prod → promote.

## Hash note (found while testing the gate)

Drizzle stores the sha256 of the raw SQL file text. This Windows checkout has `core.autocrlf=true`, so 0018 and others are CRLF on disk and LF in git — the same migration has two hashes depending on who applied it. The gate previously compared only the raw-file hash and would have reported false "missing" migrations. Fixed: it now accepts raw, LF-normalised or CRLF-normalised hash (`src/lib/release/migration-compat.ts`).

## Milestone 3 addendum: migrations 0039 and 0040 (historical)

Verified **locally only** (disposable PostgreSQL 18.7, roles `meptor_migrator`/`meptor_app`/`meptor_auth`, no superuser, no `BYPASSRLS`).

| Check | Result |
|---|---|
| Fresh `migrate` 0000-0040 | OK, 41 ledger rows at that time |
| Upgrade rehearsal list in `tests/pg/rehearsal.suite.ts` | updated to expect 0039 and 0040 as the last two entries (an intentional addition; no assertion weakened) |
| 0039 is additive and reversible | creates one function, replaces one SELECT policy. Rollback: `DROP POLICY user_directory_select ON "user"`, recreate `USING (app_any_role())`, drop the function. Not needed for correctness of older code, which simply sees fewer people |
| 0039 data impact | none (no rows touched). Behaviour: users with **no organisation membership** disappear from the User management page (they cannot use the app anyway, see O1) |
| 0039 grants | `REVOKE ALL ... FROM PUBLIC`; `GRANT EXECUTE ... TO meptor_app` inside the migration (guarded by `IF EXISTS` role). `03-grants-after-migration.sql` needs no change; tested that PUBLIC cannot execute the helper |
| 0040 lock behaviour | plain `CREATE INDEX IF NOT EXISTS` takes a short write lock per table; tables are small. For a very large table create the index `CONCURRENTLY` first (the migration then no-ops) |
| pgcrypto rule | neither file calls pgcrypto functions (checked by `migration-compat` journal gate) |
| `drizzle/meta/_journal.json` | entries idx 39 and 40 appended, `when` strictly increasing |
| Staging / production | **BLOCKED, not applied at that time.** Same order as before: backup, build `--skip-domain`, migrate + grants, `04-verify`, `schema:check`, promote |

## Current source addendum: migration 0041

The current journal has **42 entries** (`idx` 0–41), ending at `0041_organisation_invitations_one_pending_per_email`. The corresponding SQL first revokes older pending duplicates and then creates a partial unique index. This session did not connect to PostgreSQL because the sandbox denied localhost access, so there is **no new evidence** that 0041 (or any migration) is applied to staging or production, and no PostgreSQL suite was run. Before a release, the DBA must confirm database identity and ledger, rehearse the exact pending range on an isolated disposable copy, review the duplicate-revocation data effect, then follow the backup → migration → grants → verification sequence.
