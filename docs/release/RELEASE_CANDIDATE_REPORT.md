# Release candidate report: migrations 0017-0041, invitations, tenant isolation

Date: 2026-12-07 · Branch `feature/phase-8-production-readiness` @ `e8020e3` (+ large uncommitted working tree).
Scope decision (owner): migrations **0017-0041 in original order**, subject to confirmation of the real production ledger. Included: invitations, tenant isolation, rate limiting, security fixes. Excluded: Razorpay, billing UI, payment integrations, platform billing pages.
Method: **repository-only**. No PostgreSQL, staging or production connection. No database object changed. Nothing committed, pushed, merged or deployed. Razorpay and billing were not enabled. The staged onboarding rename is untouched.

## 1. Razorpay webhook cannot process events while Razorpay is excluded

Evidence from `src/app/api/webhooks/razorpay/route.ts`, `src/lib/billing/razorpay-adapter.ts`, `src/db/index.ts`, `src/proxy.ts`:

| Layer | Behaviour with Razorpay excluded (no `RAZORPAY_*`, no `WEBHOOK_DATABASE_URL`) |
|---|---|
| Reachability | `/api/webhooks/razorpay` is in the proxy `PUBLIC` list, so **anyone on the internet can reach it** without a session. It is the only protection-by-code path, not by routing. |
| Header checks | Missing `x-razorpay-signature` returns 400; missing `x-razorpay-event-id` returns 400. |
| Adapter activation | `getRazorpayAdapter()` returns `null` unless **both** `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are set, so the route returns **500 "Provider not configured"**. Nothing is parsed or written. |
| Signature | If the keys were set but `RAZORPAY_WEBHOOK_SECRET` was not, `verifyWebhookSignature` returns `false`, so the route returns **401**. HMAC-SHA256 over the raw body, constant-time compare. |
| Database identity | `getWebhookDb()` **throws in production** unless `WEBHOOK_DATABASE_URL` is set to a URL different from `DATABASE_URL`, so even a valid signature cannot reach the database with the app role. The webhook SQL functions are also revoked from `meptor_app` (0028, `03-grants`). |
| Database objects | 0028 grants the `app_webhook_*` functions only to `meptor_webhook` (guarded by `IF EXISTS`); that role is not created in this release. |

Conclusion: **fail-closed on three independent conditions** (adapter keys, webhook secret, dedicated DB role). With the owner's exclusion applied nothing can process an event.

Residual risk (documented, not changed): there is **no explicit kill switch**. Anyone who later sets `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` **and** `WEBHOOK_DATABASE_URL` and creates `meptor_webhook` turns the path on. Recommended optional hardening (needs approval, not done): return 404 from the route unless an explicit `BILLING_ENABLED=true` is set. Also, `PAYMENT_PROVIDER` unset or `test` already throws in production (`provider.ts:231`).

Billing UI and API are **still compiled into the build** (`/admin/billing`, `/admin/platform/billing/*`, `/api/organisations/current/billing/*`, `/api/platform/billing/*`). They fail safe: platform pages need `PLATFORM_ADMIN_EMAILS` (production returns "not platform admin" if empty, `platform-admin.ts:43`), `app_platform_*` functions need a row in `platform_admins` (empty), and checkout throws without a provider. "Excluded" therefore means *not reachable in practice*, not *removed*. If the owner wants the pages physically absent, that is a separate code change.

## 2. Migration 0038 (org-scoped keys + `settings` backfill) and 0041 (invitation revocations)

### 0038: exact data impact
| Step | Effect | Can it fail? |
|---|---|---|
| Re-scope 10 unique keys (quote/order/invoice numbers, payment idempotency key, `leads` external id, `income_entries`, `exchange_rates`, `import_mappings`, `targets`, `consultant_budgets`) | Old global unique constraint/index dropped, new `(organisation_id, key…)` unique index created. **No row changes.** | No. The new key is weaker than the old one, so existing rows satisfy it. Constraint names (`*_unique` in 0000/0002) match the `DROP … IF EXISTS` names, so the global constraints really are removed. |
| `settings` add `organisation_id`, backfill | **Every existing settings row is updated** to organisation `00000000-0000-4000-8000-000000000001` (created by 0019). | Only if that organisation is missing. 0019 inserts it earlier in the same range. |
| Per-organisation copies | For every organisation other than `…0001`, **copies of all settings rows are inserted**. On the production path (0016 to 0041 in one run) 0019 creates exactly one organisation, so **zero copies**. On any database that already has several organisations (staging rehearsal, local) it inserts `(orgs-1) x settings` rows. | No |
| NOT NULL, primary key `(organisation_id, key)`, FK `ON DELETE CASCADE`, restrictive tenant policy | Table rewrite/validation lock on `settings` (small, about 10 rows). | No |
| Lock | Plain `CREATE UNIQUE INDEX` holds a write lock per table; maintenance window recommended. | n/a |

### 0038: rollback limitations
- **Not safely reversible after any organisation writes data.** Restoring global uniqueness fails as soon as two organisations hold the same quote/invoice number or idempotency key. Restoring `settings` to a single global row per key requires choosing one organisation's value and discarding the rest.
- **Old application code is incompatible** with the new schema: its `settings` insert has no `organisation_id` (NOT NULL) and its `ON CONFLICT (key)` has no matching constraint. Rolling the app back without rolling the database back breaks settings.
- Therefore the only real rollback is **restore from the pre-migration backup** (or point-in-time recovery). Plan the migration window so it ends **before** the first organisation write, or accept that data written afterwards is lost on restore.

### 0041: exact data impact
- `UPDATE organisation_invitations SET status = 'revoked'` for every `pending` row that has a **newer pending row for the same organisation and case-insensitive email**; the newest is kept. Ties broken by `(created_at, id)`.
- **Expired invitations that are still `pending` are counted** (expiry is not a stored status). An old expired pending row is revoked if a newer pending row exists; if it is the only one, it stays pending and keeps occupying the unique slot until the next invite for that email retires it (`organisation-invitations.ts`: marks it `expired` first).
- Then creates the partial unique index `organisation_invitations_one_pending_per_email` on `(organisation_id, lower(email)) WHERE status = 'pending'`.
- On the production path the table **does not exist at 0016**: it is created empty by 0022 in the same run, so 0041 revokes **0 rows**. The data effect applies only to a database where 0022 was applied earlier (staging, local).
- Rollback limitation: the revocation has **no marker or audit row**. After the fact you cannot tell which `revoked` rows were set by 0041. `DROP INDEX` is trivial, but the statuses cannot be restored without the backup. Revoked invitations are also not re-sendable (tokens are hashed).

Read-only pre-check for the DBA, only on a database where 0022 is already applied:

```sql
select organisation_id, lower(email) as email, count(*) as pending_rows
from public.organisation_invitations where status = 'pending'
group by 1, 2 having count(*) > 1;   -- each group loses (count-1) rows to 'revoked'
```

## 3. Migration 0033 (current-subscription unique index): duplicate-data failure conditions

Evidence, not assumption:
- Production catalog observation (`docs/release/DATABASE_MIGRATION_COMPATIBILITY.md`, 2026-12-06, read-only, runtime role): `organisation_subscriptions` was **absent** in production. 0025 creates it, empty, in the same run, and nothing between 0025 and 0033 inserts subscription rows (the only insert in source is `src/lib/billing/subscriptions.ts:115`, an application path that is excluded). So on the production path the index is built on an empty table and **cannot fail**.
- That observation is **not a ledger read** and is dated. It does not cover staging or any database where 0025 was applied earlier, and the production state must be re-confirmed by the DBA immediately before the run.

What 0033 does: `DROP INDEX org_subscriptions_org_active_uq` (previously unique only on `status = 'active'`), then `CREATE UNIQUE INDEX org_subscriptions_org_current_uq ON (organisation_id) WHERE status IN ('trialing','active','past_due')`.

**Failure condition:** any organisation with **two or more rows** in `trialing`, `active` or `past_due` (the old index only blocked two `active`, so active+trialing, active+past_due, two trialing, trialing+past_due were all allowed). The file itself says duplicates are not cleaned. Failure raises `23505`; the migration transaction rolls back and the ledger stays at 0032, with the old index intact. 0033 never deletes data.

Pre-check (read-only), only where 0025 was applied earlier:

```sql
select organisation_id, count(*) as live_rows, array_agg(status)
from public.organisation_subscriptions where status in ('trialing','active','past_due')
group by 1 having count(*) > 1;   -- must return 0 rows
```

If it returns rows, stop and escalate: do not edit the migration. Billing is excluded, so the owner decides how to resolve each duplicate (for example cancel the stale row) as a separate reviewed data fix.

## 4. Grants and post-migration verification scripts: review result

Grant sources: the migrations themselves (0026, 0031, 0032, 0037, 0039 grant `EXECUTE`/DML to `meptor_app` inside `IF EXISTS` role guards), then `docs/production/03-grants-after-migration.sql` (blanket DML grant, append-only `bd_*`, billing and platform-admin revokes, webhook role block).

| Object | Required grant | Where | Status |
|---|---|---|---|
| `app_accept_invitation`, `app_create_organisation` (0026), `app_seed_organisation_defaults` (0037), `app_is_org_member` (0039) | `EXECUTE` to `meptor_app`, revoked from PUBLIC | In each migration | Verified in SQL |
| 0031 helpers (`app_user_role`, `app_assigned_*`, `app_invoice_has_allocations`) | PUBLIC revoked, `meptor_app` re-granted | 0031 | Verified in SQL |
| `app_rate_limits` | DML to `meptor_app`, RLS on | 0032 + blanket grant in 03 | Verified in SQL |
| `organisation_invitations` | DML via blanket grant; tenant RLS (0022, 0024) | 03 | Verified in SQL |
| `billing_events`, `billing_webhook_events`, `platform_admins`, `app_webhook_*`, `app_platform_*` | Append-only / no access / `meptor_app` has no webhook execute | 0028-0030, 03 | Verified in SQL |

Defects found and fixed in this task (repository files only, nothing run):
1. **`03-grants-after-migration.sql` would abort if `meptor_webhook` does not exist.** The billing block ran `REVOKE ALL ON TABLE billing_webhook_events FROM meptor_webhook` unconditionally; PostgreSQL raises `42704 role does not exist`, which the surrounding `DO` block does not catch. Because the owner decision is **not** to create that role, the production grants step would have failed. Fixed with an `IF EXISTS (pg_roles)` guard.
2. **`04-verify.sql` check 8 expected 17 migrations**; now expects **42** (0000-0041), 17 before.
3. **`04-verify.sql` had no check for any 0017-0041 object.** Added checks 12-19: invitation/rate-limit/index existence, privileged-function PUBLIC/app execute matrix, webhook functions not executable by `meptor_app`, `meptor_webhook` absent, `platform_admins` unreadable, `app_rate_limits` privileges, `user_directory_select` tenant policy, `settings` primary key and null count, no duplicate pending invitations, no duplicate live subscriptions.

Notes for the DBA running `04-verify.sql`: check 2 will list `billing_webhook_events` and `subscription_plans` (no RLS by design) in addition to `identity_verification_keys`. `schema:check` (`pnpm schema:check --database-url-env <VAR>`) is the ledger gate and still requires the billing tables and `app_rate_limits`.

Not verified (needs a database): that the updated scripts execute without error. They were reviewed, not run. Run them first on a disposable copy.

## 5. Proposed commits (nothing committed)

Current index holds **only** the onboarding rename (`onboarding/page.tsx -> onboarding-form.tsx`); a new untracked `onboarding/page.tsx` also exists. Do not run `git reset` or `git add -A`. A plain `git commit` commits the staged rename, so it belongs in commit 2 and the new `page.tsx` must be added with it.

Order matters: 1 builds the database, 2 depends on it, 3 tests both, 4 documents.

**Commit 1: `db: organisation onboarding, tenant isolation and rate-limit migrations 0026-0041`**
- `drizzle/0026_*.sql` through `drizzle/0041_*.sql` (16 files), `drizzle/meta/_journal.json`
- `src/db/schema.ts`, `src/db/bootstrap.ts`
- `docs/production/03-grants-after-migration.sql`, `docs/production/04-verify.sql`
- Mixed file: `src/db/index.ts` also adds the webhook connection (`getWebhookDb`). Use `git add -p` to take only the non-webhook hunks, or accept it as part of the DB layer.
- Mixed file: `artifacts/release-qa/postgres-test-setup.sql` (about half billing grants). Prefer leaving it out and committing it with the billing work.
- Contains the billing/webhook migrations 0028-0030, 0033, 0034 on purpose: the journal is linear and the compat gate requires the 0025 tables (see the scope decision).

**Commit 2: `feat: organisation invitations, onboarding and tenant guards`**
- `src/lib/organisation-invitations.ts`, `src/lib/rate-limit.ts`, `src/lib/admin-tenant-guard.ts`
- `src/lib/organisation-context.ts`, `src/lib/organisation-permissions.ts`, `src/lib/auth.ts`
- `src/app/api/organisations/route.ts`, `src/app/api/organisations/invitations/accept/route.ts`
- `src/app/api/organisations/current/invitations/route.ts`, `.../invitations/[invitationId]/route.ts`, `.../members/route.ts`, `.../members/[memberId]/route.ts`
- `src/app/(app)/onboarding/onboarding-form.tsx` (staged rename) **and** the new `src/app/(app)/onboarding/page.tsx`
- Optional hunks: `src/lib/release/migration-compat.ts` (the schema gate) can go here or in commit 1.

**Commit 3: `test: invitations, tenant isolation, migration rehearsal`**
- `tests/organisation-invitations.test.ts`, `tests/organisation-invitations-db.test.ts`, `tests/organisation-invitations-route.test.ts`, `tests/admin-tenant-guard.test.ts`, `tests/migration-compat.test.ts`
- `tests/pg/m25-organisation-invitations-rbac.pg.test.ts`, `tests/pg/m27-org-defaults-and-audit.pg.test.ts`, `tests/pg/m28-two-organisation-acceptance.pg.test.ts`, `tests/pg/m29-user-directory-isolation.pg.test.ts`, `tests/pg/onboarding.suite.ts`, `tests/pg/rehearsal.suite.ts`, `tests/pg/m21-organisation.pg.test.ts`
- Leave out until the billing decision: `tests/billing*`, `tests/pg/billing-rls.pg.test.ts`, `tests/pg/webhook-security.pg.test.ts`, `tests/pg/platform-admin-security.pg.test.ts`, `tests/pg/m26-platform-integrations.pg.test.ts`.

**Commit 4: `docs: release candidate report, migration compatibility and checklist`**
- `docs/release/RELEASE_CANDIDATE_REPORT.md`, `docs/release/DATABASE_MIGRATION_COMPATIBILITY.md`, `docs/release/REMAINING_WORK_AND_BLOCKERS.md`, `docs/release/ROLLBACK_AND_RECOVERY_RUNBOOK.md`, `docs/PRODUCTION_CHECKLIST.md`
- `docs/production/PRODUCTION_MIGRATION_EXECUTION_RUNBOOK.md`, `docs/production/PRODUCTION_RELEASE_EXECUTION_RUNBOOK.md`

**Not for these commits (left untouched):** everything billing/Razorpay (`src/lib/billing/*`, webhook route, billing pages and routes, `docs/production/BILLING_*`, `RAZORPAY_*`), the pagination/CSRF/e2e/mobile work, stray logs (`e2e-*.log`, `.agents/`, `.next-m4-release-webpack/`), and every other modified file in the 229-entry working tree. `docs/release/MILESTONE_3_COMMIT_MANIFEST.md` has a broader earlier grouping.

## 6. Verified, unresolved, approvals

**Verified (by reading source and SQL only):**
- Webhook route fails closed in three independent ways; no event can be processed while Razorpay is excluded.
- 0038 and 0041 data effects and rollback limits as stated in section 2; constraint names matched the `DROP … IF EXISTS` targets.
- 0033 failure condition identified, with a pre-check; no deletes anywhere.
- Required grants are in migrations/03 and every privileged function is revoked from PUBLIC.
- Journal untouched; 0017-0041 contiguous. Migration rewrite avoided.

**Unresolved risks:**
- Production ledger never read; 0016 is inferred. The pending range depends on it.
- The edited `03`/`04` scripts have not been executed.
- No explicit billing kill switch; billing UI and API remain in the build.
- 0038 and 0041 are not reversible without the backup; old app code is incompatible with 0038.
- Session-expiry E2E is **still unverified** (not re-run, not claimed).
- No test, typecheck or build was run in this task. Earlier suites are not re-asserted here.
- Everything is uncommitted; the working tree mixes release scope with unrelated work.

**Owner approvals needed:** see the release checklist, `docs/PRODUCTION_CHECKLIST.md`, section "Release candidate: exact external approvals".
