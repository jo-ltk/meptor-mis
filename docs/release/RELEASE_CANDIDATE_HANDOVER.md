# Meptor MIS: release candidate handover (FROZEN)

Frozen 2026-12-07 on branch `feature/phase-8-production-readiness` @ `e8020e3` plus an uncommitted working tree.
Detail and evidence: `docs/release/RELEASE_CANDIDATE_REPORT.md`. Approval boxes: `docs/PRODUCTION_CHECKLIST.md`, section "Release candidate: exact external approvals".

## 0. Status in one paragraph

Release candidate = migrations **0017-0041 in original order** + invitations + tenant isolation + rate limiting + security fixes. **Razorpay, billing UI, payment integrations and platform billing pages are excluded.** Everything below marked **UNEXECUTED** has never been run by anyone in this session: no database was contacted, nothing was built or deployed, nothing was committed or staged beyond the pre-existing onboarding rename. **No go-live approval exists.**

## 1. Freeze record

- Nothing staged by this work. Index holds only the pre-existing rename `src/app/(app)/onboarding/page.tsx -> onboarding-form.tsx` (R100). A new untracked `onboarding/page.tsx` also exists.
- Migration journal: 42 entries, idx 0-41 sequential, `when` strictly increasing. Not modified in this freeze.
- Migration SQL 0026-0041 not modified in this freeze. Fingerprints (first 16 hex of SHA-256 of the working-tree bytes; line endings matter, see `migration-compat.ts` hash note):

```
1f8b2d6332c850f5  drizzle/meta/_journal.json
8859b8a082dd8acb  0026_organisation_onboarding_functions.sql
8f2c6c1b2c3b0fb7  0027_organisation_integrations_permissive_rls.sql
cce92487d3cb72c6  0028_webhook_privileged_functions.sql
97bc5b688059a87e  0029_platform_admin_privileged_functions.sql
e95794e7158544aa  0030_billing_tables_rls_and_least_privilege.sql
37588103280713ea  0031_revoke_public_security_definer_execute.sql
a4611d47c6359bda  0032_app_rate_limits.sql
7dfa85f779cde502  0033_subscription_current_uniqueness.sql
0877e6d470d29828  0034_webhook_apply_subscription_charged_update_period.sql
5c9a1e5473c42ce3  0035_org_scoped_config_uniqueness.sql
4ac86e672a1ad694  0036_keyset_pagination_indexes.sql
919047c934f2dc4b  0037_seed_organisation_defaults_function.sql
9d2ea3654a9e64e5  0038_org_scoped_business_keys_and_settings.sql
4540178787be10d1  0039_user_directory_tenant_scope.sql
07ffbd7a75689d47  0040_foreign_key_lookup_indexes.sql
d33dcb5dc4478954  0041_organisation_invitations_one_pending_per_email.sql
2c7fc703c2bb2e63  docs/production/03-grants-after-migration.sql
24d66c51651e6a0c  docs/production/04-verify.sql
```

Re-check before use: `sha256sum <file> | cut -c1-16`. A mismatch means the candidate changed after the freeze; stop and re-review.
- Working tree otherwise preserved (about 230 entries, mostly unrelated work). The only files changed by the previous task were `03`, `04`, `docs/PRODUCTION_CHECKLIST.md` and `docs/release/RELEASE_CANDIDATE_REPORT.md`; this freeze adds only this file.

## 2. Static consistency check of the grants and verification scripts (done, static only)

Compared `03-grants-after-migration.sql`, `04-verify.sql` and migrations 0026-0041 by reading and by text comparison. **Not executed against any database.**

| Check | Result |
|---|---|
| The 8 `app_webhook_*` signatures granted/revoked in 03 vs `REVOKE` list in 0028 | Identical (compared mechanically) |
| The 7 `app_platform_*` functions in 03 vs `CREATE FUNCTION` in 0029 | Same names |
| 03 `DO $$` / `END $$` blocks | 5 / 5, balanced |
| 03 with `meptor_webhook` absent (owner decision) | Guarded: table revoke, grant block and function grants are all inside `pg_roles` checks; webhook functions revoked only from `PUBLIC, meptor_app` |
| 04 check 2 expected "no RLS" tables vs tables created in migrations without `ENABLE ROW LEVEL SECURITY` | Same three: `billing_webhook_events`, `identity_verification_keys`, `subscription_plans` |
| 04 check 4 (`meptor_auth` reads) vs 03 auth grant | Consistent (account, rate_limit, session, user, verification) |
| 04 checks 12-19 object names vs migrations (`org_subscriptions_org_current_uq` 0033, `organisation_invitations_one_pending_per_email` 0041, `app_rate_limits` 0032, `user_directory_select` + `app_is_org_member` 0039, `settings` PK 0038) | Match |
| 04 check 8 expects 42 rows | Matches journal length |
| 04 SQL syntax (lateral/ordinality, `LIKE 'app\_%'`) | Read-only; reads valid; **not parsed by PostgreSQL** |

Known limits (not defects): 04 check 13 lists every SECURITY DEFINER `app_*` function; rows other than the onboarding/tenant/platform-admin/0031 helpers and `app_webhook_*` have no stated expected value, so the DBA compares them with the rehearsal copy. Check 17 reads `settings` rows, which assumes it runs as the owner or `postgres` (RLS not forced on the owner).

## 3. Proposed commit groups (documented, NOT created; details in the report, section 5)

1. **Database:** migrations 0026-0041, `_journal.json`, `schema.ts`, `bootstrap.ts`, `03`, `04` (`git add -p` for `src/db/index.ts`).
2. **Invitations/onboarding:** `organisation-invitations.ts`, `rate-limit.ts`, `admin-tenant-guard.ts`, org context/permissions/auth, organisation and invitation routes, onboarding (staged rename + new `page.tsx`).
3. **Tests:** invitation, tenant guard, migration-compat, `m25/m27/m28/m29`, `onboarding.suite`, `rehearsal.suite`.
4. **Docs:** release docs, `PRODUCTION_CHECKLIST.md`, migration and release runbooks.

Excluded from all four: billing/Razorpay code, tests and docs, pagination/CSRF/e2e/mobile work, stray logs, `.agents/`, build folders.

## 4. Action lists by role (all UNEXECUTED)

### DBA / database owner
1. **UNEXECUTED:** confirm target database identity; read `drizzle.__drizzle_migrations` as `meptor_migrator` (read-only). Production is only inferred at 0016 (17 rows).
2. **UNEXECUTED:** where 0022 or 0025 were applied earlier, run the 0041 and 0033 pre-checks (report sections 2 and 3). Both must return 0 rows.
3. **UNEXECUTED:** verified backup (`pg_dump --schema public --schema drizzle`) plus a restore test on a disposable database.
4. **UNEXECUTED:** rehearse exactly 0017-0041, then `03`, then `04`, on a disposable copy of production data. Every `04` check must print its stated expectation.
5. Create roles `meptor_migrator`, `meptor_app`, `meptor_auth` only. **Do not create `meptor_webhook`.**
6. On release day: migrate, run `03`, run `04`, run `pnpm schema:check --database-url-env <VAR>` (pass = exit 0).

### Release owner
1. Confirm the target is production-as-inferred or accept the real ledger result; approve the migration range.
2. Approve the 0038 and 0041 data effects and rollback limits: not reversible without the backup; old app code is incompatible with 0038; choose a window that ends before the first organisation write.
3. Confirm the Razorpay-excluded configuration: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `WEBHOOK_DATABASE_URL`, `PAYMENT_PROVIDER` unset; `PLATFORM_ADMIN_EMAILS` unset or an approved list.
4. Decide on the billing pages and APIs that stay compiled in but unreachable in practice, and the unprotected-by-switch webhook route: accept as is, or order a `BILLING_ENABLED` kill switch or removal as a separate change.
5. Review and approve the four commits; confirm the onboarding rename stays staged and the new `page.tsx` is added in commit 2.
6. Accept the session-expiry E2E as **unverified** or have it rerun on staging.
7. Confirm the production domain, secrets and invitation email sender (without a sender the admin shares the link manually).

### Staging owner
1. Provide a `meptor_migrator` URL for staging (none exists; staging is believed to be at 0016, unconfirmed).
2. **UNEXECUTED:** after approval, the DBA runs the same backup, 0017-0041, `03`, `04`, `schema:check` sequence on staging first.
3. **UNEXECUTED:** run the staging browser suite and the session-expiry E2E there. Never run `pnpm test:pg` against staging or production (it wipes the target).

### Deployer
1. Start only after every DBA and release-owner item above is recorded as done with evidence.
2. Deploy only from a clean worktree of the approved commit, never the shared main folder.
3. Order (all UNEXECUTED): backup, build `--skip-domain` (`node scripts/with-env.mjs <profile> ...`), migrate, `03`, `04`, `schema:check`, promote.
4. Revert any `tsconfig.json` include edits made by the build. Do not touch secrets, key ids or the identity key.
5. Rollback plan: restore the pre-migration backup; the migrations are not reversible by SQL once organisations write data.

## 5. Everything unexecuted (do not read any of this as passed)

- No connection to local, staging or production PostgreSQL in this or the previous task.
- `03-grants-after-migration.sql` and `04-verify.sql` (both edited): not run.
- Pre-checks for 0033 and 0041: not run.
- Migration 0017-0041 on production data: not rehearsed by this work (earlier docs record local rehearsals only).
- `pnpm typecheck`, `lint`, `test`, `test:pg`, `test:e2e`, `build`, `schema:check`: not run in this freeze.
- Session-expiry E2E: unverified.
- No commit, push, merge, deploy or tag.
- Razorpay and billing: not enabled, not removed.

## 6. Residual risks

- Production ledger unread; 0016 inferred; pending range depends on it.
- 0038 and 0041 are not reversible without backup.
- Billing code, UI and routes remain in the build; the webhook route is public and has no explicit kill switch, only configuration-based fail-closed behaviour.
- The working tree mixes release scope with unrelated work and stray files; commit hygiene depends on the owner following the group lists.
